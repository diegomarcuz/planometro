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

A fonte é o portal de dados abertos da ANS. Cada build grava os dados num Postgres (Neon) que não apaga nada: quando a ANS muda um número, a versão anterior continua lá, com a data da mudança. O site é montado a partir do banco. O formulário "Reportar erro" grava na tabela `reportes` por uma função que só consegue inserir.

```
ANS (CSVs públicos)
   │  baixados a cada build
   ▼
etl/build_data.py   → grava no banco (versionado), lê o que vale hoje e gera public/data/*.json
etl/build_pages.py  → uma página + imagem de prévia por operadora, sitemap
etl/checar.py       → refaz as contas do zero e procura e-mail/CPF/telefone; se falhar, não publica
   │
   ▼
Vercel (site estático)       Releases do GitHub ← CSVs originais da ANS + SHA-256
```

- **Deploy:** todo push na `main` gera um deploy na Vercel, que roda o ETL no build.
- **Atualização:** `.github/workflows/atualizar.yml` roda nos dias 12 e 20. Se a ANS publicou mês novo, arquiva os CSVs originais num Release e faz um commit vazio, o que dispara o deploy (o build grava no banco).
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

## Contribuir

Contribuições são bem-vindas por fork + Pull Request. Veja [CONTRIBUTING.md](CONTRIBUTING.md).

## Licença

Código sob a licença [MIT](LICENSE). Os dados são públicos e pertencem à ANS (Agência Nacional de Saúde Suplementar).
