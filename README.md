# Planômetro

Como está o seu plano de saúde? Reclamações, nota oficial e o que mais dá problema em cada operadora de assistência médica do Brasil, **só com dado público da ANS**.

## Regra do projeto

Nada é estimado. Todo número do site vem de uma base publicada pela ANS ou de uma conta simples e documentada em cima dela (por exemplo, a média de 12 meses do IGR). Quando a ANS não publica um dado, o site mostra um traço.

## Fontes

| Dado | Base da ANS | Atualização |
|---|---|---|
| Reclamações por 100 mil beneficiários (IGR) | `IGR/IGR_versao_2023/pda-023-igr.csv` | mensal |
| Reclamações uma a uma (assunto, UF, resposta do beneficiário) | `demandas_dos_consumidores_nip/` | mensal |
| Nota de desempenho (IDSS) | `historico_idss-020/` | anual |
| Cadastro das operadoras ativas (sem e-mails e representantes) | `operadoras_de_plano_de_saude_ativas/Relatorio_cadop.csv` | diária |
| Reajuste do agrupamento (coletivos com menos de 30 vidas) | `percentuais_de_reajuste_de_agrupamento-055/` | anual |

Todas em https://dadosabertos.ans.gov.br/FTP/PDA/

## Arquitetura

Não há banco de dados. A fonte da verdade é o portal de dados abertos da ANS, e o histórico conferido fica versionado neste repositório.

```
ANS (CSVs públicos)
   │  baixados a cada build
   ▼
etl/build_data.py   → refaz todas as contas e gera public/data/*.json
etl/build_pages.py  → uma página + imagem de prévia por operadora, sitemap
etl/checar.py       → refaz as contas do zero e procura e-mail/CPF/telefone; se falhar, não publica
   │
   ▼
Vercel (site estático)       historico/AAAA-MM/  ← foto mensal + SHA-256 dos arquivos da ANS
```

- **Deploy:** todo push na `main` gera um deploy na Vercel, que roda o ETL no build.
- **Atualização:** `.github/workflows/atualizar.yml` roda nos dias 12 e 20. Se a ANS publicou mês novo, salva a foto em `historico/` e faz commit, o que dispara o deploy.
- **Rodar localmente:**

```bash
python3 etl/build_data.py --out public/data
python3 etl/build_pages.py      # precisa de pillow para as imagens de prévia
python3 etl/checar.py
python3 -m http.server -d public 8000
```

## Limites

- Os dados são por operadora, não por hospital, produto ou rede credenciada.
- Só entram reclamações registradas na ANS.
- Planos exclusivamente odontológicos ficam de fora por enquanto.
