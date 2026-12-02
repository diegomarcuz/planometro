"""
Planômetro: guarda uma "foto" dos números publicados em cada mês da ANS.

Para cada novo mês do IGR, copia os resumos (operadoras, setor, meta) para
historico/AAAA-MM/ e registra a impressão digital (SHA-256) e o tamanho de cada
arquivo bruto baixado da ANS. Assim qualquer pessoa consegue provar o que o site
mostrava e a partir de quais arquivos, mesmo se a ANS mudar o passado depois.

Uso:  python etl/foto_mensal.py --dados /tmp/public/data --cache .cache [--historico historico]
Sai com código 0 e imprime "nova" ou "sem-mudanca".
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import shutil


def sha256(caminho):
    h = hashlib.sha256()
    with open(caminho, "rb") as f:
        for bloco in iter(lambda: f.read(1 << 20), b""):
            h.update(bloco)
    return h.hexdigest()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--dados", required=True)
    ap.add_argument("--cache", required=True)
    ap.add_argument("--historico", default="historico")
    args = ap.parse_args()

    meta = json.load(open(os.path.join(args.dados, "meta.json"), encoding="utf-8"))
    mes = meta["igr"]["ultima_competencia"]
    destino = os.path.join(args.historico, mes)
    if os.path.exists(os.path.join(destino, "meta.json")):
        print("sem-mudanca")
        return

    os.makedirs(destino, exist_ok=True)
    for nome in ("operadoras.json", "setor.json", "meta.json"):
        shutil.copy(os.path.join(args.dados, nome), os.path.join(destino, nome))
    brutos = {}
    for nome in sorted(os.listdir(args.cache)):
        caminho = os.path.join(args.cache, nome)
        if os.path.isfile(caminho) and nome.endswith(".csv"):
            brutos[nome] = {"sha256": sha256(caminho), "bytes": os.path.getsize(caminho)}
    with open(os.path.join(destino, "fontes.json"), "w", encoding="utf-8") as f:
        json.dump({"competencia": mes, "gerado_em": meta["gerado_em"],
                   "atualizado_ans": meta["igr"].get("atualizado_ans"),
                   "fontes": meta["fontes"], "arquivos_brutos": brutos}, f, ensure_ascii=False, indent=2)
    print("nova")


if __name__ == "__main__":
    main()
