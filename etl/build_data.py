"""
Planômetro: ETL dos dados abertos da ANS.

Baixa as bases públicas da ANS e gera JSON estáticos em public/data/.
Regra: só dado publicado. Nada é estimado. O que não existe fica null.

Uso:  python etl/build_data.py [--out public/data] [--cache .cache]
"""
from __future__ import annotations

import argparse
import csv
import io
import json
import os
import sys
import urllib.request
from collections import Counter, defaultdict
from datetime import datetime, timezone

BASE = "https://dadosabertos.ans.gov.br/FTP/PDA"
FONTES = {
    "igr": f"{BASE}/IGR/IGR_versao_2023/pda-023-igr.csv",
    "cadop": f"{BASE}/operadoras_de_plano_de_saude_ativas/Relatorio_cadop.csv",
    "idss": f"{BASE}/historico_idss-020/pda-020-historico-idss-2016_2025.csv",
    "nip": f"{BASE}/demandas_dos_consumidores_nip/pda-013-demandas_dos_consumidores_nip-{{ano}}.csv",
    "reajuste": f"{BASE}/percentuais_de_reajuste_de_agrupamento-055/pda-055-Percentuais_de_Reajuste_de_Agrupamento.csv",
}
csv.field_size_limit(10**9)
MIN_RESPOSTAS = 30        # abaixo disso o % de resolvidos não é exibido
MIN_MESES_TAXA = 3        # meses com beneficiários exigidos para a taxa da janela
MIN_BEN_TENDENCIA = 1000  # média mínima de beneficiários no período anterior para comparar


# ---------------------------------------------------------------- utilidades
def baixar(url, cache):
    os.makedirs(cache, exist_ok=True)
    destino = os.path.join(cache, url.rsplit("/", 1)[-1])
    if not os.path.exists(destino):
        print(f"baixando {url}", file=sys.stderr)
        req = urllib.request.Request(url, headers={"User-Agent": "planometro-etl"})
        with urllib.request.urlopen(req, timeout=600) as r, open(destino + ".tmp", "wb") as f:
            while chunk := r.read(1 << 20):
                f.write(chunk)
        os.replace(destino + ".tmp", destino)
    return destino


def ler_csv(caminho):
    raw = open(caminho, "rb").read()
    try:
        texto = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = raw.decode("latin-1")
    return csv.DictReader(io.StringIO(texto), delimiter=";")


def num(v):
    if v is None:
        return None
    s = str(v).strip()
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    if s == "":
        return None
    try:
        return float(s)
    except ValueError:
        return None


def reg(v):
    return str(v or "").strip().zfill(6)


def limpa(v):
    v = (v or "").strip()
    return v or None


# ---------------------------------------------------------------- bases
def carregar_cadop(cache):
    """Cadastro de operadoras ativas. E-mail e representante NÃO são publicados."""
    ops = {}
    for row in ler_csv(baixar(FONTES["cadop"], cache)):
        r = reg(row.get("REGISTRO_OPERADORA"))
        ops[r] = {
            "cnpj": limpa(row.get("CNPJ")),
            "razao": limpa(row.get("RAZAO_SOCIAL")),
            "fantasia": limpa(row.get("NOME_FANTASIA")),
            "modalidade": limpa(row.get("MODALIDADE")),
            "cidade": limpa(row.get("CIDADE")),
            "uf": limpa(row.get("UF")),
            "registro_ans_desde": limpa(row.get("DATA_REGISTRO_ANS")),
        }
    return ops


def carregar_igr(cache):
    """IGR mensal por operadora (somente cobertura de assistência médica)."""
    serie = defaultdict(dict)
    nomes, portes = {}, {}
    atualizado = None
    for row in ler_csv(baixar(FONTES["igr"], cache)):
        cob = (row.get("COBERTURA") or "").lower()
        if "méd" not in cob and "med" not in cob:
            continue
        r = reg(row.get("REGISTRO_OPERADORA"))
        comp = limpa(row.get("COMPETENCIA"))
        if not comp:
            continue
        serie[r][comp] = {
            "c": comp,
            "igr": num(row.get("IGR")),
            "rec": num(row.get("QTD_RECLAMACOES")),
            "ben": num(row.get("QTD_BENEFICIARIOS")),
            "cb": limpa(row.get("COMPETENCIA_BENEFICIARIO")),
        }
        if comp >= max(serie[r]):
            nomes[r] = limpa(row.get("RAZAO_SOCIAL"))
            portes[r] = limpa(row.get("PORTE_OPERADORA"))
        dt = limpa(row.get("DT_ATUALIZACAO"))
        if dt and (atualizado is None or dt > atualizado):
            atualizado = dt
    return serie, nomes, portes, atualizado


def carregar_idss(cache):
    out = {}
    for row in ler_csv(baixar(FONTES["idss"], cache)):
        r = reg(row.get("REGISTRO_OPERADORA"))
        hist = []
        for col, val in row.items():
            if col and col.startswith("IDSS_"):
                partes = col.split("_")  # IDSS_<ano do programa>_<ano-base>
                v = num(val)
                if v is not None and len(partes) == 3:
                    hist.append({"ano": int(partes[1]), "base": int(partes[2]), "idss": v})
        if hist:
            out[r] = sorted(hist, key=lambda h: h["ano"])
    return out


def carregar_reajuste(cache):
    """Reajuste único do agrupamento (contratos coletivos com menos de 30 vidas)."""
    out = defaultdict(list)
    for row in ler_csv(baixar(FONTES["reajuste"], cache)):
        r = reg(row.get("REGISTRO_OPERADORA"))
        ciclo = num(row.get("CICLO"))
        if ciclo is None:
            continue
        out[r].append({
            "ciclo": int(ciclo),
            "tipo": limpa(row.get("TP_AGRUPAMENTO")),
            "unico": num(row.get("PCT_UNICO")),
            "ambulatorial": num(row.get("PCT_AMBULATORIAL")),
            "hosp_sem_obst": num(row.get("PCT_INT_SEM_OBSTET")),
            "hosp_com_obst": num(row.get("PCT_INT_COM_OBSTET")),
            "contratos": num(row.get("QT_CONTRATOS")),
            "beneficiarios": num(row.get("QT_BENEF")),
        })
    for r in out:
        out[r].sort(key=lambda x: x["ciclo"])
    return out


def assunto_curto(a):
    partes = [p.strip() for p in (a or "").split(">>") if p.strip()]
    return " › ".join(partes[-2:]) if partes else "Não informado"


def carregar_nip(cache, anos):
    """Agrega as demandas NIP (uma linha por reclamação) por operadora e mês."""
    por_mes = defaultdict(Counter)
    assuntos = defaultdict(lambda: defaultdict(Counter))
    ufs = defaultdict(lambda: defaultdict(Counter))
    resol = defaultdict(lambda: defaultdict(Counter))
    meses = set()
    for ano in anos:
        caminho = baixar(FONTES["nip"].format(ano=ano), cache)
        with open(caminho, encoding="utf-8-sig", errors="replace", newline="") as f:
            for row in csv.DictReader(f, delimiter=";"):
                a, m = limpa(row.get("ANO_REFERENCIA")), limpa(row.get("MES_REFERENCIA"))
                if not a or not m:
                    continue
                mes = f"{a}-{m.zfill(2)}"
                r = reg(row.get("REGISTRO_OPERADORA"))
                meses.add(mes)
                por_mes[r][mes] += 1
                assuntos[r][mes][assunto_curto(row.get("ASSUNTO"))] += 1
                ufs[r][mes][limpa(row.get("UF_BENEFICIARIO")) or "NI"] += 1
                resp = limpa(row.get("RESPOSTA_BENEFICIARIO"))
                if resp:
                    resol[r][mes][resp] += 1
    return por_mes, assuntos, ufs, resol, sorted(meses)


# ---------------------------------------------------------------- banco
def linhas_igr_todas(cache):
    """Todas as linhas do IGR (todas as coberturas), para guardar no banco como a ANS publicou."""
    for row in ler_csv(baixar(FONTES["igr"], cache)):
        comp = limpa(row.get("COMPETENCIA"))
        if not comp:
            continue
        yield (reg(row.get("REGISTRO_OPERADORA")), comp, limpa(row.get("COBERTURA")) or "",
               limpa(row.get("RAZAO_SOCIAL")), limpa(row.get("PORTE_OPERADORA")), num(row.get("IGR")),
               num(row.get("QTD_RECLAMACOES")), num(row.get("QTD_BENEFICIARIOS")),
               limpa(row.get("COMPETENCIA_BENEFICIARIO")), limpa(row.get("DT_ATUALIZACAO")))


def arquivos_brutos(cache):
    import hashlib
    out = {}
    for nome in sorted(os.listdir(cache)):
        caminho = os.path.join(cache, nome)
        if os.path.isfile(caminho) and nome.endswith(".csv"):
            h = hashlib.sha256()
            with open(caminho, "rb") as f:
                for bloco in iter(lambda: f.read(1 << 20), b""):
                    h.update(bloco)
            out[nome] = {"sha256": h.hexdigest(), "bytes": os.path.getsize(caminho)}
    return out


def gravar_e_ler_banco(cache, cadop, idss, reajuste, nip):
    """Grava a carga no banco (versionada) e devolve o que vale hoje, lido do próprio banco."""
    import banco
    por_mes, nip_ass, nip_uf, nip_resp, nip_meses = nip
    con = banco.conectar()
    banco.aplicar_schema(con)
    carga = banco.iniciar_carga(con, os.environ.get("ORIGEM_CARGA") or ("vercel-" + os.environ.get("VERCEL_ENV", "local")), arquivos_brutos(cache))
    try:
        resumo = {}
        resumo["operadoras"] = banco.versionar(con, "operadoras", [
            (r, c["cnpj"], c["razao"], c["fantasia"], c["modalidade"], c["cidade"], c["uf"], c["registro_ans_desde"])
            for r, c in cadop.items()], carga)
        resumo["igr"] = banco.versionar(con, "igr", linhas_igr_todas(cache), carga)
        resumo["idss"] = banco.versionar(con, "idss", [
            (r, h["ano"], h["base"], h["idss"]) for r, hs in idss.items() for h in hs], carga)
        resumo["reajuste"] = banco.versionar(con, "reajuste", [
            (r, x["ciclo"], x["tipo"] or "", x["unico"], x["ambulatorial"], x["hosp_sem_obst"], x["hosp_com_obst"],
             x["contratos"], x["beneficiarios"]) for r, xs in reajuste.items() for x in xs], carga)
        if nip_meses:
            linhas = []
            for dim, fonte in (("assunto", nip_ass), ("uf", nip_uf), ("resposta", nip_resp)):
                for r, meses in fonte.items():
                    for mes, cont in meses.items():
                        for valor, n in cont.items():
                            linhas.append((r, mes, dim, valor, n))
            resumo["nip"] = banco.versionar(con, "nip", linhas, carga, escopo=("mes", nip_meses))
        vigente = banco.ler_vigente(con)
        competencia = max((c for s in vigente["igr"][0].values() for c in s), default=None)
        banco.concluir_carga(con, carga, competencia, resumo)
        vigente["carga"] = {**(vigente["carga"] or {}), "id": carga, "resumo": resumo}
        print(f"carga {carga} gravada no banco: {json.dumps(resumo)}", file=sys.stderr)
        return vigente
    except Exception as e:
        banco.falhar_carga(con, carga, e)
        raise
    finally:
        con.close()


# ---------------------------------------------------------------- contas
def taxa_janela(serie_meses, janela, minimo):
    """Reclamações ÷ beneficiários × 100 mil, somando os meses da janela que existem."""
    meses = [c for c in janela if c in serie_meses and serie_meses[c]["ben"]]
    if len(meses) < minimo:
        return None, len(meses), None
    rec = sum(serie_meses[c]["rec"] or 0 for c in meses)
    ben = sum(serie_meses[c]["ben"] for c in meses)
    return round(rec / ben * 100000, 2), len(meses), ben / len(meses)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/data")
    ap.add_argument("--cache", default=".cache")
    ap.add_argument("--sem-nip", action="store_true", help="pula a base NIP (testes rápidos)")
    ap.add_argument("--banco", action="store_true", help="grava no banco e monta o site a partir dele")
    args = ap.parse_args()
    os.makedirs(os.path.join(args.out, "op"), exist_ok=True)

    cadop = carregar_cadop(args.cache)
    igr, nomes, portes, igr_atualizado = carregar_igr(args.cache)
    idss = carregar_idss(args.cache)
    reajuste = carregar_reajuste(args.cache)

    nip_carregado = None
    if not args.sem_nip:
        ultima_arquivo = max(c for s_ in igr.values() for c in s_)
        ano_fim = int(ultima_arquivo[:4])
        nip_carregado = carregar_nip(args.cache, [ano_fim - 1, ano_fim])
    info_banco = None
    if args.banco and os.environ.get("VERCEL_ENV", "production") != "production":
        print("deploy de preview: não toca no banco de produção; site montado direto dos CSVs", file=sys.stderr)
        args.banco = False
    if args.banco:
        sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
        vigente = gravar_e_ler_banco(args.cache, cadop, idss, reajuste,
                                     nip_carregado or ({}, {}, {}, {}, []))
        cadop = vigente["cadop"]
        igr, nomes, portes, igr_atualizado = vigente["igr"]
        idss, reajuste = vigente["idss"], vigente["reajuste"]
        if nip_carregado:
            nip_carregado = vigente["nip"]
        info_banco = vigente["carga"]

    todas_comp = sorted({c for s in igr.values() for c in s})
    ultima = todas_comp[-1]
    janela12 = todas_comp[-12:]
    janela_ant = todas_comp[-24:-12]
    janela60 = set(todas_comp[-60:])
    idss_ano_atual = max((h["ano"] for v in idss.values() for h in v), default=None)
    reaj_ciclo_atual = max((x["ciclo"] for v in reajuste.values() for x in v), default=None)

    nip_meses = []
    if nip_carregado:
        nip_por_mes, nip_ass, nip_uf, nip_resp, nip_meses = nip_carregado
    nip_janela = nip_meses[-12:]

    lista, detalhes = [], {}
    for r, s in igr.items():
        if ultima not in s or not s[ultima]["ben"]:
            continue  # só quem tem beneficiário de assistência médica no último mês publicado
        cad = cadop.get(r, {})
        hist_idss = idss.get(r, [])
        idss_atual = next((h for h in hist_idss if h["ano"] == idss_ano_atual), None)
        igr12, meses12, ben12 = taxa_janela(s, janela12, MIN_MESES_TAXA)
        igr_ant, meses_ant, ben_ant = taxa_janela(s, janela_ant, 12)
        # tendência só quando o período anterior é completo e comparável em tamanho
        comparavel = (
            igr12 is not None and meses12 == 12 and igr_ant is not None
            and ben_ant >= MIN_BEN_TENDENCIA and ben12 and ben_ant >= 0.5 * ben12
        )
        reaj = reajuste.get(r, [])
        reaj_atual = [x for x in reaj if x["ciclo"] == reaj_ciclo_atual]
        item = {
            "r": r,
            "nome": cad.get("fantasia") or nomes.get(r) or cad.get("razao"),
            "razao": cad.get("razao") or nomes.get(r),
            "mod": cad.get("modalidade"),
            "uf": cad.get("uf"),
            "cidade": cad.get("cidade"),
            "porte": portes.get(r),
            "ativa": r in cadop,
            "ben": s[ultima]["ben"],
            "igr": s[ultima]["igr"],
            "igr12": igr12,
            "meses12": meses12,
            "igr12_ant": igr_ant if comparavel else None,
            "rec12": sum((s[c]["rec"] or 0) for c in janela12 if c in s),
            "idss": idss_atual["idss"] if idss_atual else None,
            "idss_ultimo": hist_idss[-1] if hist_idss else None,
            "reajuste": reaj_atual[0]["unico"] if reaj_atual else None,
        }
        lista.append(item)
        detalhes[r] = {
            **item,
            "cadastro": cad or None,
            "igr_serie": [s[c] for c in sorted(s) if c in janela60],
            "idss_serie": hist_idss,
            "reajuste_serie": reaj,
        }

    # médias do setor e por porte, sempre pela mesma conta (soma ÷ soma)
    def media(filtro):
        rec = ben = 0
        for r, s in igr.items():
            if not filtro(r):
                continue
            for c in janela12:
                if c in s and s[c]["ben"]:
                    rec += s[c]["rec"] or 0
                    ben += s[c]["ben"]
        return round(rec / ben * 1e5, 2) if ben else None

    setor = {
        "igr12": media(lambda r: True),
        "porte_igr12": {p: media(lambda r, p=p: portes.get(r) == p) for p in ("Grande", "Médio", "Pequeno")},
        "serie": [],
    }
    for c in todas_comp[-36:]:
        rec = sum((s[c]["rec"] or 0) for s in igr.values() if c in s)
        ben = sum((s[c]["ben"] or 0) for s in igr.values() if c in s)
        setor["serie"].append({"c": c, "rec": rec, "ben": ben, "igr": round(rec / ben * 1e5, 2) if ben else None})

    if nip_meses:
        da_lista = set(detalhes)
        ass_setor, total_setor = Counter(), 0
        for r in nip_ass:
            for mes in nip_janela:
                cont = nip_ass[r].get(mes, {})
                if r in da_lista:
                    ass_setor.update(cont)
                    total_setor += sum(cont.values())
        setor["assuntos"] = [{"a": a, "n": n} for a, n in ass_setor.most_common(15)]
        setor["assuntos_total"] = total_setor

        for r, det in detalhes.items():
            ass, ufc, resp = Counter(), Counter(), Counter()
            for mes in nip_janela:
                ass.update(nip_ass[r].get(mes, {}))
                ufc.update(nip_uf[r].get(mes, {}))
                resp.update(nip_resp[r].get(mes, {}))
            sim, nao = resp.get("Sim, resolvido", 0), resp.get("Não resolvido", 0)
            pct = round(sim / (sim + nao) * 100, 1) if (sim + nao) >= MIN_RESPOSTAS else None
            det["nip"] = {
                "janela": [nip_janela[0], nip_janela[-1]] if nip_janela else None,
                "total": sum(ass.values()),
                "por_mes": [{"c": m, "n": nip_por_mes[r].get(m, 0)} for m in nip_meses],
                "assuntos": [{"a": a, "n": n} for a, n in ass.most_common(10)],
                "ufs": [{"uf": u, "n": n} for u, n in ufc.most_common()],
                "resolvido": {"sim": sim, "nao": nao},
            }
            top = det["nip"]["assuntos"][0]["a"] if det["nip"]["assuntos"] else None
            for alvo in (det, next(x for x in lista if x["r"] == r)):
                alvo["resolvido_pct"] = pct
                alvo["respostas"] = sim + nao
                alvo["top_assunto"] = top

    for r, det in detalhes.items():
        with open(os.path.join(args.out, "op", f"{r}.json"), "w", encoding="utf-8") as f:
            json.dump(det, f, ensure_ascii=False, separators=(",", ":"))

    lista.sort(key=lambda x: -(x["ben"] or 0))
    cb = [s[ultima]["cb"] for s in igr.values() if ultima in s and s[ultima]["cb"]]
    meta = {
        "gerado_em": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "igr": {
            "ultima_competencia": ultima,
            "competencia_beneficiarios": max(cb) if cb else None,
            "janela12": [janela12[0], janela12[-1]],
            "atualizado_ans": igr_atualizado,
            "min_meses": MIN_MESES_TAXA,
        },
        "nip": {"meses": [nip_meses[0], nip_meses[-1]] if nip_meses else None,
                "janela12": [nip_janela[0], nip_janela[-1]] if nip_janela else None},
        "idss": {"ano_atual": idss_ano_atual,
                 "ano_base": next((h["base"] for v in idss.values() for h in v if h["ano"] == idss_ano_atual), None)},
        "reajuste": {"ciclo_atual": reaj_ciclo_atual},
        "total_operadoras": len(lista),
        "total_beneficiarios": sum(x["ben"] or 0 for x in lista),
        "fontes": FONTES,
        "banco": info_banco,
    }

    def salvar(nome, obj):
        with open(os.path.join(args.out, nome), "w", encoding="utf-8") as f:
            json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))

    salvar("operadoras.json", lista)
    salvar("setor.json", setor)
    salvar("meta.json", meta)
    print(json.dumps(meta, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
