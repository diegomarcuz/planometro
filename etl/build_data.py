"""
Planômetro — ETL dos dados abertos da ANS.

Baixa as bases públicas da Agência Nacional de Saúde Suplementar e gera
arquivos JSON estáticos em public/data/ para o site.

Regra de ouro: só dado publicado. Nada estimado. O que não existe fica null.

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
}
csv.field_size_limit(10**9)
MIN_RESPOSTAS = 30  # abaixo disso o % de resolvidos não é exibido (amostra pequena)


# ---------------------------------------------------------------- utilidades
def baixar(url: str, cache: str) -> str:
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


def ler_csv(caminho: str):
    raw = open(caminho, "rb").read()
    try:
        texto = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        texto = raw.decode("latin-1")
    return csv.DictReader(io.StringIO(texto), delimiter=";")


def num(v):
    if v is None:
        return None
    v = str(v).strip().replace(".", "").replace(",", ".") if "," in str(v) else str(v).strip()
    if v == "":
        return None
    try:
        return float(v)
    except ValueError:
        return None


def reg(v) -> str:
    return str(v or "").strip().zfill(6)


def limpa(v) -> str | None:
    v = (v or "").strip()
    return v or None


# ---------------------------------------------------------------- bases
def carregar_cadop(cache):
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
            "site": limpa(row.get("ENDERECO_ELETRONICO")),
            "registro_ans_desde": limpa(row.get("DATA_REGISTRO_ANS")),
        }
    return ops


def carregar_igr(cache):
    """IGR mensal por operadora (somente cobertura 'Assistência médica')."""
    serie = defaultdict(dict)  # reg -> comp -> dict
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
                partes = col.split("_")  # IDSS_<ano programa>_<ano base>
                v = num(val)
                if v is not None and len(partes) == 3:
                    hist.append({"ano": int(partes[1]), "base": int(partes[2]), "idss": v})
        if hist:
            out[r] = sorted(hist, key=lambda h: h["ano"])
    return out


def assunto_curto(a: str) -> str:
    partes = [p.strip() for p in (a or "").split(">>") if p.strip()]
    return " › ".join(partes[-2:]) if partes else "Não informado"


def carregar_nip(cache, anos):
    """Agrega as demandas NIP (reclamações) por operadora e mês."""
    por_mes = defaultdict(Counter)            # reg -> {AAAA-MM: n}
    assuntos = defaultdict(lambda: defaultdict(Counter))  # reg -> mes -> assunto -> n
    ufs = defaultdict(lambda: defaultdict(Counter))
    resol = defaultdict(lambda: defaultdict(Counter))     # reg -> mes -> resposta -> n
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


# ---------------------------------------------------------------- montagem
def soma_janela(serie_meses: dict, janela: list[str]):
    rec = sum((serie_meses[c]["rec"] or 0) for c in janela if c in serie_meses)
    ben = sum((serie_meses[c]["ben"] or 0) for c in janela if c in serie_meses)
    n = sum(1 for c in janela if c in serie_meses and serie_meses[c]["ben"])
    if not ben or n < len(janela):
        return None
    return round(rec / ben * 100000, 2)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="public/data")
    ap.add_argument("--cache", default=".cache")
    ap.add_argument("--sem-nip", action="store_true", help="pula a base NIP (rápido, p/ testes)")
    args = ap.parse_args()
    os.makedirs(os.path.join(args.out, "op"), exist_ok=True)

    cadop = carregar_cadop(args.cache)
    igr, nomes, portes, igr_atualizado = carregar_igr(args.cache)
    idss = carregar_idss(args.cache)

    todas_comp = sorted({c for s in igr.values() for c in s})
    ultima = todas_comp[-1]
    janela12 = todas_comp[-12:]
    janela_ant = todas_comp[-24:-12]
    janela60 = set(todas_comp[-60:])

    nip_meses = []
    if not args.sem_nip:
        ano_fim = int(ultima[:4])
        nip_por_mes, nip_ass, nip_uf, nip_resp, nip_meses = carregar_nip(args.cache, [ano_fim - 1, ano_fim])
    nip_janela = nip_meses[-12:]

    lista = []
    for r, s in igr.items():
        if ultima not in s or not s[ultima]["ben"]:
            continue  # só quem tem beneficiário de assistência médica na última competência
        cad = cadop.get(r, {})
        idss_hist = idss.get(r, [])
        item = {
            "r": r,
            "nome": cad.get("fantasia") or nomes.get(r) or cad.get("razao"),
            "razao": cad.get("razao") or nomes.get(r),
            "mod": cad.get("modalidade"),
            "uf": cad.get("uf"),
            "porte": portes.get(r),
            "ben": s[ultima]["ben"],
            "igr": s[ultima]["igr"],
            "igr12": soma_janela(s, janela12),
            "igr12_ant": soma_janela(s, janela_ant) if len(janela_ant) == 12 else None,
            "rec12": sum((s[c]["rec"] or 0) for c in janela12 if c in s),
            "idss": idss_hist[-1]["idss"] if idss_hist else None,
            "idss_ano": idss_hist[-1]["ano"] if idss_hist else None,
            "ativa": r in cadop,
        }
        lista.append(item)

        # detalhe por operadora
        det = {
            **item,
            "cadastro": cad or None,
            "igr_serie": [s[c] for c in sorted(s) if c in janela60],
            "idss_serie": idss_hist,
        }
        if nip_meses:
            ass, ufc, resp = Counter(), Counter(), Counter()
            for mes in nip_janela:
                ass.update(nip_ass[r].get(mes, {}))
                ufc.update(nip_uf[r].get(mes, {}))
                resp.update(nip_resp[r].get(mes, {}))
            det["nip"] = {
                "janela": [nip_janela[0], nip_janela[-1]] if nip_janela else None,
                "total": sum(ass.values()),
                "por_mes": [{"c": m, "n": nip_por_mes[r].get(m, 0)} for m in nip_meses],
                "assuntos": [{"a": a, "n": n} for a, n in ass.most_common(10)],
                "ufs": [{"uf": u, "n": n} for u, n in ufc.most_common()],
                "resposta_beneficiario": [{"r": k, "n": n} for k, n in resp.most_common()],
            }
            # % "resolvido" segundo o próprio beneficiário (só quem respondeu sim/não)
            sim, nao = resp.get("Sim, resolvido", 0), resp.get("Não resolvido", 0)
            pct = round(sim / (sim + nao) * 100, 1) if (sim + nao) >= MIN_RESPOSTAS else None
            item["resolvido_pct"] = det["resolvido_pct"] = pct
            item["respostas"] = det["respostas"] = sim + nao
            item["top_assunto"] = det["top_assunto"] = det["nip"]["assuntos"][0]["a"] if det["nip"]["assuntos"] else None
        with open(os.path.join(args.out, "op", f"{r}.json"), "w", encoding="utf-8") as f:
            json.dump(det, f, ensure_ascii=False, separators=(",", ":"))

    lista.sort(key=lambda x: -(x["ben"] or 0))

    # panorama do setor (somas do que foi publicado)
    setor_serie = []
    for c in todas_comp[-36:]:
        rec = sum((s[c]["rec"] or 0) for s in igr.values() if c in s)
        ben = sum((s[c]["ben"] or 0) for s in igr.values() if c in s)
        setor_serie.append({"c": c, "rec": rec, "ben": ben, "igr": round(rec / ben * 1e5, 2) if ben else None})
    rec12 = sum((s[c]["rec"] or 0) for s in igr.values() for c in janela12 if c in s)
    ben12 = sum((s[c]["ben"] or 0) for s in igr.values() for c in janela12 if c in s)
    setor = {"serie": setor_serie, "igr12": round(rec12 / ben12 * 1e5, 2) if ben12 else None}
    if nip_meses:
        ass = Counter()
        for r in nip_ass:
            for mes in nip_janela:
                ass.update(nip_ass[r].get(mes, {}))
        setor["assuntos"] = [{"a": a, "n": n} for a, n in ass.most_common(15)]

    meta = {
        "gerado_em": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "igr": {"ultima_competencia": ultima, "competencia_beneficiarios": max((s[ultima]["cb"] or "") for s in igr.values() if ultima in s) or None, "janela12": [janela12[0], janela12[-1]], "atualizado_ans": igr_atualizado},
        "nip": {"meses": [nip_meses[0], nip_meses[-1]] if nip_meses else None, "janela12": [nip_janela[0], nip_janela[-1]] if nip_janela else None},
        "idss": {"ultimo_ano": max((h["ano"] for v in idss.values() for h in v), default=None)},
        "total_operadoras": len(lista),
        "total_beneficiarios": sum(x["ben"] or 0 for x in lista),
        "fontes": FONTES,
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
