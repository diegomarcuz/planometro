"""
Planômetro: gravação versionada no banco (Postgres/Neon) e leitura do que vale hoje.

Segurança: nomes de tabela e coluna vêm só das constantes deste arquivo. Todo valor
vindo de arquivo externo entra por COPY ou por parâmetro (%s), nunca colado no SQL.
"""
from __future__ import annotations

import json
import os
from collections import Counter, defaultdict

import psycopg
from psycopg import sql

TABELAS = {
    "igr": (("registro", "competencia", "cobertura"),
            ("razao_social", "porte", "igr", "reclamacoes", "beneficiarios", "competencia_beneficiario", "atualizado_ans")),
    "operadoras": (("registro",),
                   ("cnpj", "razao_social", "nome_fantasia", "modalidade", "cidade", "uf", "registro_ans_desde")),
    "idss": (("registro", "ano"), ("ano_base", "idss")),
    "reajuste": (("registro", "ciclo", "tipo"),
                 ("pct_unico", "pct_ambulatorial", "pct_hosp_sem_obst", "pct_hosp_com_obst", "contratos", "beneficiarios")),
    "nip": (("registro", "mes", "dimensao", "valor"), ("n",)),
}


def conectar():
    url = os.environ.get("DATABASE_URL_UNPOOLED") or os.environ.get("DATABASE_URL")
    if not url:
        raise SystemExit("DATABASE_URL não configurada")
    return psycopg.connect(url, autocommit=False)


def senha_derivada(finalidade):
    """Senha/chave derivada da senha do dono do banco (HMAC-SHA256).

    Assim nenhuma senha nova precisa ser criada à mão ou passar por alguém:
    o build e a função do formulário calculam a mesma coisa a partir da variável
    de ambiente que a Vercel já guarda.
    """
    import hashlib
    import hmac
    from urllib.parse import urlparse
    base = os.environ.get("DATABASE_PGPASSWORD") or urlparse(
        os.environ.get("DATABASE_URL_UNPOOLED") or os.environ.get("DATABASE_URL", "")).password
    if not base:
        raise SystemExit("senha do banco não encontrada no ambiente")
    return hmac.new(base.encode(), f"planometro:{finalidade}".encode(), hashlib.sha256).hexdigest()


def senha_funciona(con, senha):
    """Tenta entrar como `formulario` no mesmo servidor; True se a senha atual já vale."""
    info = con.info
    try:
        psycopg.connect(host=info.host, port=info.port, dbname=info.dbname, user="formulario",
                        password=senha, sslmode="require", connect_timeout=10).close()
        return True
    except psycopg.Error:
        return False


def garantir_papel_formulario(con):
    """Cria/atualiza o usuário `formulario`, que só pode chamar registrar_reporte()."""
    senha = senha_derivada("formulario")  # o Neon só aceita texto puro (ele mesmo guarda o hash)
    with con.cursor() as cur:
        cur.execute("SELECT 1 FROM pg_roles WHERE rolname = 'formulario'")
        existe = cur.fetchone()
        if existe and senha_funciona(con, senha):
            # Já está certo: não reenviamos a senha (menos chance de ela aparecer em algum log).
            pass
        elif existe:
            # ALTER não pode citar SUPERUSER (exige superusuário); o papel já nasceu NOSUPERUSER.
            cur.execute(sql.SQL("ALTER ROLE formulario WITH LOGIN NOCREATEDB NOCREATEROLE "
                                "NOINHERIT CONNECTION LIMIT 20 PASSWORD {}").format(sql.Literal(senha)))
        else:
            cur.execute(sql.SQL("CREATE ROLE formulario WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE "
                                "NOINHERIT CONNECTION LIMIT 20 PASSWORD {}").format(sql.Literal(senha)))
        cur.execute("ALTER ROLE formulario SET statement_timeout = '5s'")
    con.commit()


def aplicar_schema(con):
    garantir_papel_formulario(con)
    caminho = os.path.join(os.path.dirname(__file__), "schema.sql")
    with con.cursor() as cur:
        cur.execute(open(caminho, encoding="utf-8").read())
    con.commit()


def iniciar_carga(con, origem, arquivos):
    with con.cursor() as cur:
        cur.execute("INSERT INTO cargas (origem, arquivos) VALUES (%s, %s) RETURNING id",
                    (origem, json.dumps(arquivos)))
        carga = cur.fetchone()[0]
    con.commit()
    return carga


def versionar(con, tabela, linhas, carga, escopo=None):
    """Grava `linhas` (lista de tuplas na ordem chaves + colunas) sem apagar nada.

    - valor igual ao vigente: nada muda;
    - valor diferente: a versão vigente é fechada (carga_fim) e a nova entra;
    - chave que sumiu da ANS (dentro do `escopo`): a versão vigente é fechada.
    `escopo` = (coluna, lista de valores) limita o que conta como "sumiu".
    """
    chaves, colunas = TABELAS[tabela]
    todas = chaves + colunas
    t = sql.Identifier(tabela)
    ident = [sql.Identifier(c) for c in todas]
    chave_eq = sql.SQL(" AND ").join(sql.SQL("t.{c} = s.{c}").format(c=sql.Identifier(c)) for c in chaves)
    tup_t = sql.SQL(", ").join(sql.SQL("t.{}").format(sql.Identifier(c)) for c in colunas)
    tup_s = sql.SQL(", ").join(sql.SQL("s.{}").format(sql.Identifier(c)) for c in colunas)
    with con.cursor() as cur:
        cur.execute(sql.SQL("CREATE TEMP TABLE stg ON COMMIT DROP AS SELECT {} FROM {} WITH NO DATA")
                    .format(sql.SQL(", ").join(ident), t))
        with cur.copy(sql.SQL("COPY stg ({}) FROM STDIN").format(sql.SQL(", ").join(ident))) as cp:
            vistos = set()
            for linha in linhas:
                k = linha[:len(chaves)]
                if k in vistos:
                    continue  # chave repetida no arquivo: vale a primeira ocorrência
                vistos.add(k)
                cp.write_row(linha)
        cur.execute(sql.SQL(
            "UPDATE {t} t SET carga_fim = %s FROM stg s WHERE {eq} AND t.carga_fim IS NULL "
            "AND ({tt}) IS DISTINCT FROM ({ts})").format(t=t, eq=chave_eq, tt=tup_t, ts=tup_s), (carga,))
        alteradas = cur.rowcount
        filtro, params = sql.SQL(""), [carga]
        if escopo:
            filtro = sql.SQL(" AND t.{} = ANY(%s)").format(sql.Identifier(escopo[0]))
            params.append(list(escopo[1]))
        cur.execute(sql.SQL(
            "UPDATE {t} t SET carga_fim = %s WHERE t.carga_fim IS NULL{f} "
            "AND NOT EXISTS (SELECT 1 FROM stg s WHERE {eq})").format(t=t, f=filtro, eq=chave_eq), params)
        removidas = cur.rowcount
        cur.execute(sql.SQL(
            "INSERT INTO {t} ({cols}, carga_inicio) SELECT {scols}, %s FROM stg s "
            "WHERE NOT EXISTS (SELECT 1 FROM {t} t WHERE {eq} AND t.carga_fim IS NULL)").format(
                t=t, cols=sql.SQL(", ").join(ident),
                scols=sql.SQL(", ").join(sql.SQL("s.{}").format(i) for i in ident), eq=chave_eq), (carga,))
        inseridas = cur.rowcount
    con.commit()
    return {"novas": inseridas - alteradas, "alteradas": alteradas, "removidas": removidas}


def concluir_carga(con, carga, competencia, resumo):
    with con.cursor() as cur:
        cur.execute("UPDATE cargas SET status = 'concluida', concluida_em = now(), igr_competencia = %s, resumo = %s "
                    "WHERE id = %s", (competencia, json.dumps(resumo), carga))
    con.commit()


def falhar_carga(con, carga, erro):
    con.rollback()
    with con.cursor() as cur:
        cur.execute("UPDATE cargas SET status = 'falhou', concluida_em = now(), resumo = %s WHERE id = %s",
                    (json.dumps({"erro": str(erro)[:500]}), carga))
    con.commit()


# ---------------------------------------------------------------- leitura do que vale hoje
def _f(v):
    return None if v is None else float(v)


def ler_vigente(con):
    """Reconstrói, a partir do banco, as mesmas estruturas que o ETL usa para as contas."""
    with con.cursor() as cur:
        cur.execute("SELECT registro, cnpj, razao_social, nome_fantasia, modalidade, cidade, uf, registro_ans_desde "
                    "FROM operadoras WHERE carga_fim IS NULL")
        cadop = {r: {"cnpj": c, "razao": rz, "fantasia": f, "modalidade": m, "cidade": ci, "uf": uf,
                     "registro_ans_desde": d.isoformat() if d else None}
                 for r, c, rz, f, m, ci, uf, d in cur.fetchall()}

        cur.execute("SELECT registro, competencia, razao_social, porte, igr, reclamacoes, beneficiarios, "
                    "competencia_beneficiario, atualizado_ans FROM igr "
                    "WHERE carga_fim IS NULL AND (lower(cobertura) LIKE '%méd%' OR lower(cobertura) LIKE '%med%') "
                    "ORDER BY registro, competencia")
        serie, nomes, portes, atualizado = defaultdict(dict), {}, {}, None
        for r, comp, rz, porte, ig, rec, ben, cb, at in cur.fetchall():
            serie[r][comp] = {"c": comp, "igr": _f(ig), "rec": _f(rec), "ben": _f(ben), "cb": cb}
            nomes[r], portes[r] = rz, porte  # ordenado por competência: fica a mais recente
            if at and (atualizado is None or at.isoformat() > atualizado):
                atualizado = at.isoformat()

        cur.execute("SELECT registro, ano, ano_base, idss FROM idss WHERE carga_fim IS NULL ORDER BY registro, ano")
        idss = defaultdict(list)
        for r, ano, base, v in cur.fetchall():
            idss[r].append({"ano": ano, "base": base, "idss": _f(v)})

        cur.execute("SELECT registro, ciclo, tipo, pct_unico, pct_ambulatorial, pct_hosp_sem_obst, pct_hosp_com_obst, "
                    "contratos, beneficiarios FROM reajuste WHERE carga_fim IS NULL ORDER BY registro, ciclo")
        reajuste = defaultdict(list)
        for r, ciclo, tipo, u, a, hs, hc, ct, bn in cur.fetchall():
            reajuste[r].append({"ciclo": ciclo, "tipo": tipo, "unico": _f(u), "ambulatorial": _f(a),
                                "hosp_sem_obst": _f(hs), "hosp_com_obst": _f(hc), "contratos": _f(ct),
                                "beneficiarios": _f(bn)})

        cur.execute("SELECT registro, mes, dimensao, valor, n FROM nip WHERE carga_fim IS NULL")
        por_mes = defaultdict(Counter)
        assuntos = defaultdict(lambda: defaultdict(Counter))
        ufs = defaultdict(lambda: defaultdict(Counter))
        resol = defaultdict(lambda: defaultdict(Counter))
        meses = set()
        for r, mes, dim, valor, n in cur.fetchall():
            meses.add(mes)
            if dim == "assunto":
                assuntos[r][mes][valor] += n
                por_mes[r][mes] += n
            elif dim == "uf":
                ufs[r][mes][valor] += n
            else:
                resol[r][mes][valor] += n

        cur.execute("SELECT id, iniciada_em, resumo FROM cargas WHERE status = 'concluida' ORDER BY id DESC LIMIT 1")
        ultima = cur.fetchone()
        cur.execute("SELECT count(*) FROM cargas WHERE status = 'concluida'")
        n_cargas = cur.fetchone()[0]
    con.commit()
    carga_info = {"id": ultima[0], "em": ultima[1].isoformat(), "resumo": ultima[2], "total_cargas": n_cargas} if ultima else None
    return {
        "cadop": cadop, "igr": (serie, nomes, portes, atualizado), "idss": dict(idss), "reajuste": dict(reajuste),
        "nip": (por_mes, assuntos, ufs, resol, sorted(meses)), "carga": carga_info,
    }
