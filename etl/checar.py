"""
Planômetro: conferência automática dos dados gerados, antes de publicar.

Se qualquer conferência falhar, o build para e o site não é atualizado.
1. Nenhum e-mail, CPF ou telefone nos arquivos publicados.
2. As contas do site batem quando refeitas do zero a partir das séries publicadas.
3. O IGR mensal publicado pela ANS bate com reclamações ÷ beneficiários × 100 mil.

Uso:  python etl/checar.py [--public public]
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys

EMAIL = re.compile(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}")
CPF = re.compile(r"\b\d{3}\.\d{3}\.\d{3}-\d{2}\b")
TELEFONE = re.compile(r"\(\d{2}\)\s?\d{4,5}-\d{4}")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--public", default="public")
    args = ap.parse_args()
    dados = os.path.join(args.public, "data")
    erros, avisos = [], []

    # 1. dados pessoais em qualquer arquivo publicado (JSON e HTML gerado)
    for raiz, _, arquivos in os.walk(args.public):
        for nome in arquivos:
            if not nome.endswith((".json", ".html", ".xml", ".txt")):
                continue
            caminho = os.path.join(raiz, nome)
            texto = open(caminho, encoding="utf-8").read()
            for rotulo, padrao in (("e-mail", EMAIL), ("CPF", CPF), ("telefone", TELEFONE)):
                achado = padrao.search(texto)
                if achado:
                    erros.append(f"{rotulo} encontrado em {caminho}: {achado.group(0)[:3]}…")

    ops = json.load(open(os.path.join(dados, "operadoras.json"), encoding="utf-8"))
    setor = json.load(open(os.path.join(dados, "setor.json"), encoding="utf-8"))
    meta = json.load(open(os.path.join(dados, "meta.json"), encoding="utf-8"))
    janela = meta["igr"]["janela12"]

    # 4. busca por preço: estrutura e valores
    pasta_precos = os.path.join(dados, "precos", "uf")
    if os.path.isdir(pasta_precos):
        muns = {m[0]: m[2] for m in json.load(open(os.path.join(dados, "precos", "municipios.json"), encoding="utf-8"))}
        n = 0
        for nome in sorted(os.listdir(pasta_precos)):
            d = json.load(open(os.path.join(pasta_precos, nome), encoding="utf-8"))
            uf = d["uf"]
            if nome != f"{uf}.json":
                erros.append(f"preços: arquivo {nome} com UF {uf}")
            for a in d["areas"]:
                fora = [m for m in a if muns.get(m) != uf]
                if fora:
                    erros.append(f"preços {uf}: área com município de outra UF ({fora[:3]})")
                    break
            for p in d["planos"]:
                n += 1
                if len(p[11]) != 10 or any((not isinstance(v, int)) or v <= 0 for v in p[11]):
                    erros.append(f"preços {uf}: plano {p[0]} sem os 10 preços positivos"); break
                if p[4] not in ("I", "A", "E"):
                    erros.append(f"preços {uf}: plano {p[0]} com contratação {p[4]}"); break
                if not (p[12] == -1 or 0 <= p[12] < len(d["areas"])):
                    erros.append(f"preços {uf}: plano {p[0]} com área inválida"); break
                if p[3] not in d["operadoras"]:
                    erros.append(f"preços {uf}: plano {p[0]} sem nome de operadora"); break
        print(f"preços: {n} registros conferidos")
        pasta_rede = os.path.join(dados, "precos", "rede")
        if os.path.isdir(pasta_rede):
            for nome in os.listdir(pasta_rede):
                d = json.load(open(os.path.join(pasta_rede, nome), encoding="utf-8"))
                nh = len(d["hospitais"])
                for pid, lst in d["planos"].items():
                    if any(not (1 <= abs(i) <= nh) for i in lst):
                        erros.append(f"rede {nome}: plano {pid} aponta para hospital inexistente"); break
                if any(len(h) != 4 or not str(h[0]).isdigit() for h in d["hospitais"]):
                    erros.append(f"rede {nome}: hospital mal formado")
            print(f"rede hospitalar: {len(os.listdir(pasta_rede))} arquivo(s) conferido(s)")

    def na_janela(c):
        return janela[0] <= c <= janela[1]

    ig_mensal_diverge = 0
    for o in ops:
        det = json.load(open(os.path.join(dados, "op", f"{o['r']}.json"), encoding="utf-8"))
        serie = det["igr_serie"]
        meses = [p for p in serie if na_janela(p["c"]) and p["ben"]]
        # 2a. taxa de 12 meses refeita do zero
        if o["igr12"] is not None:
            rec = sum(p["rec"] or 0 for p in meses)
            ben = sum(p["ben"] for p in meses)
            refeita = round(rec / ben * 1e5, 2)
            if abs(refeita - o["igr12"]) > 0.005:
                erros.append(f"{o['r']}: taxa 12 meses {o['igr12']} ≠ refeita {refeita}")
            if o["meses12"] != len(meses):
                erros.append(f"{o['r']}: meses12 {o['meses12']} ≠ {len(meses)}")
        # 2b. total de reclamações em 12 meses
        if abs(sum(p["rec"] or 0 for p in serie if na_janela(p["c"])) - o["rec12"]) > 0.5:
            erros.append(f"{o['r']}: rec12 não bate com a série")
        # 2c. % resolvido refeito
        nip = det.get("nip")
        if nip and o.get("resolvido_pct") is not None:
            s, n = nip["resolvido"]["sim"], nip["resolvido"]["nao"]
            if s + n < 30 or abs(round(s / (s + n) * 100, 1) - o["resolvido_pct"]) > 0.05:
                erros.append(f"{o['r']}: % resolvido não bate")
        # 2d. o resumo da lista é igual ao detalhe
        for k in ("igr12", "igr", "ben", "rec12", "idss", "reajuste"):
            if det.get(k) != o.get(k):
                erros.append(f"{o['r']}: campo {k} diferente entre lista e detalhe")
        # 3. IGR mensal publicado × conta (só avisa: o número exibido é o da ANS)
        for p in serie:
            if p["ben"] and p["igr"] is not None and p["rec"] is not None:
                if abs(round(p["rec"] / p["ben"] * 1e5, 2) - p["igr"]) > 0.011:
                    ig_mensal_diverge += 1

    # 2e. média do setor nos 12 meses, refeita a partir da série do setor
    rec = sum(p["rec"] for p in setor["serie"] if na_janela(p["c"]))
    ben = sum(p["ben"] for p in setor["serie"] if na_janela(p["c"]))
    if ben and abs(round(rec / ben * 1e5, 2) - setor["igr12"]) > 0.005:
        erros.append(f"média do setor {setor['igr12']} ≠ refeita {round(rec / ben * 1e5, 2)}")
    # 2f. porcentagens de assunto somam no máximo 100%
    if setor.get("assuntos") and sum(a["n"] for a in setor["assuntos"]) > setor["assuntos_total"]:
        erros.append("assuntos do setor somam mais que o total")

    if ig_mensal_diverge:
        avisos.append(f"{ig_mensal_diverge} meses em que o IGR publicado pela ANS difere da conta reclamações ÷ beneficiários")
    for a in avisos:
        print(f"aviso: {a}")
    if erros:
        print(f"{len(erros)} problema(s) encontrados; o site NÃO será publicado:", file=sys.stderr)
        for e in erros[:50]:
            print(f"  - {e}", file=sys.stderr)
        sys.exit(1)
    print(f"conferência ok: {len(ops)} operadoras, sem dados pessoais, contas batendo")


if __name__ == "__main__":
    main()
