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
| Cadastro das operadoras ativas | `operadoras_de_plano_de_saude_ativas/Relatorio_cadop.csv` | diária |

Todas em https://dadosabertos.ans.gov.br/FTP/PDA/

## Como roda

- `etl/build_data.py` baixa as bases e gera JSON em `public/data/`. Só usa a biblioteca padrão do Python.
- O site (`public/`) é HTML, CSS e JS puros, sem framework.
- Na Vercel, o build roda o ETL, então cada deploy traz os dados mais novos.
- Uma GitHub Action dispara um novo deploy todo dia 12 (secret `VERCEL_DEPLOY_HOOK`).

Rodar localmente:

```bash
python3 etl/build_data.py --out public/data
python3 -m http.server -d public 8000
```

## Limites

- Os dados são por operadora, não por hospital, produto ou rede credenciada.
- Só entram reclamações registradas na ANS.
- Planos exclusivamente odontológicos ficam de fora por enquanto.
