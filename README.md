# Sistema de Planejamento de Atividades Costeiras (SPAC) — 2026–2027

Aplicação web offline + pipeline de extração Python criada a partir da análise das tábuas de marés oficiais da **DHN / Marinha do Brasil** presentes na pasta.

## Arquivos Analisados na Pasta Raiz

Foram extraídos e validados **730 dias** (`2026-01-01` a `2027-12-31`) e **2.821 extremos (Preamar/Baixamar)** para cada um dos 3 portos oficiais:

1. **Areia Branca (Termisa) — RN** • Carta `703` • DHN 27 comp. • Lat `04° 49'.5 S` / Lon `37° 02'.4 W` • NM `1.88 m`
   - `19 - PORTO DE AREIA BRANCA - TERMISA - 67 - 69.pdf` (2026)
   - `19 - PORTO DE AREIA BRANCA - TERMISA (ESTADO DO RIO GRANDE DO NORTE) - 2027.pdf` (2027)
   - **Faixa 2026–2027:** `-0.13 m` a `3.74 m` (quadratura `<= 1.90 m`, sizígia `>= 3.05 m`)
2. **Natal (COM3DN) — RN** • Carta `811` • Marinha do Brasil 90 comp. • Lat `05° 46' S` / Lon `35° 12'.1 W` • NM `1.30 m`
   - `22 - PORTO DE NATAL - COM3DN - 76 -78.pdf` (2026)
   - `22 - PORTO DE NATAL - COMANDO DO 3º DISTRITO NAVAL - 2027.pdf` (2027)
   - **Faixa 2026–2027:** `-0.06 m` a `2.71 m` (quadratura `<= 1.35 m`, sizígia `>= 2.08 m`)
3. **Recife — PE** • Carta `902` • DHN 16 comp. • Lat `08° 03'.4 S` / Lon `34° 52' W` • NM `1.28 m`
   - `24 - PORTO DO RECIFE - 82 - 84.pdf` (2026)
   - `24 - PORTO DO RECIFE (ESTADO DE PERNAMBUCO) - 2027.pdf` (2027)
   - **Faixa 2026–2027:** `-0.03 m` a `2.67 m` (quadratura `<= 1.28 m`, sizígia `>= 2.07 m`)

## Como Usar

1. **Abrir diretamente no navegador ou instalar como App (PWA):** dê um duplo clique em `sistema_controle_mares/index.html` (funciona 100% offline via `file://`, sem precisar de servidor) ou acesse via GitHub Pages / HTTPS para instalar como **PWA** no celular/desktop (`manifest.webmanifest` + Service Worker `sw.js` com cache offline e atualização automática dos dados diários do CPTEC).
2. **Módulos disponíveis:**
   - **Painel Operacional:** curva contínua 24h (interpolação cosseno hidrográfica inclusive na virada de ano), leitura instantânea por cursor, sobreposição de critérios de atividade, tabela de extremos PM/BM, atividades programadas no dia e **Painel Meteo-Oceanográfico CPTEC/INPE** (ondas `Hs`/`Tp`/direção/agitação, vento, rajadas, chuva e temperatura de 3h em 3h a partir de 2026 + botão de atualização ao vivo via BrasilAPI/CPTEC).
   - **Atividades & OS:** cadastro com 8 presets de engenharia costeira (topografia de praia, batimetria, inspeção estrutural, mergulho técnico, acesso de embarcação, concretagem em zona de maré, coleta ambiental e personalizada), cálculo semafórico em tempo real (🟢 Viável / 🟡 Atenção / 🔴 Conflito), botão **"Sugerir Melhor Horário no Dia"**, checklist de campo, exportação CSV/JSON e **exportação do calendário em Excel (`.xlsx`) e PDF (A4 Paisagem)**.
   - **Planejador de Janelas Operacionais:** varre períodos multi-dias (inclusive cruzando 2026 → 2027) encontrando todas as janelas que atendem altura, estofo, tendência (enchente/vazante), luz solar e margem de segurança, com agendamento individual ou **em lote** (seleção múltipla de janelas com numeração sequencial e escolha da melhor sub-janela).
   - **Calendário & Comparativo:** visão mensal multi-ano (2026 e 2027) com classificação de Sizígia/Quadratura e gráfico comparativo simultâneo entre Areia Branca, Natal e Recife.
   - **Tábua Oficial DHN:** consulta integral ano a ano e mês a mês com filtros e exportação CSV.
   - **Análise de Dados (Monitoramento Costeiro):** série temporal interativa (`Hs`, `Tp`, Vento e Amplitude de Maré), Rosa de Ondas e Rosa dos Ventos (16 setores), estatísticas mensais com percentis (`P50`, `P90`, `P95`, Máx), matriz conjunta `Hs × Tp`, detector de eventos extremos (risco de ressaca), curva de operabilidade/inoperabilidade por preset e exportação em Excel (`.xlsx` com 4 abas).

## Atualizar Dados Meteo-Oceanográficos (CPTEC/INPE 2026+)

Execute o coletor completo ou o modo incremental diário (somente CPTEC/INPE: rodadas `ww3.br.tab` recentes em `ftp.cptec.inpe.br` + API oficial CPTEC via BrasilAPI):

```bash
# Coleta completa (desde 2026-01-01)
python sistema_controle_mares/scripts/coletar_cptec_2026.py

# Atualizacao incremental rapida (ultimos 7 dias via CPTEC/INPE)
python sistema_controle_mares/scripts/coletar_cptec_2026.py --incremental --days-back 7
```

O workflow [atualizar-cptec.yml](.github/workflows/atualizar-cptec.yml) executa o modo incremental automaticamente no GitHub Actions todos os dias às **07:00 (UTC-03)**, validando os testes antes de atualizar `data/meteo_2026.json`, `data/meteo_2026.js` e `data/historico_cptec_2026.csv`.

## Reprocessar / Adicionar Novos PDFs DHN

Coloque novos PDFs oficiais no formato DHN na pasta pai e execute:

```bash
python sistema_controle_mares/scripts/extrair_mares.py
```

O script agrupa automaticamente os PDFs por porto, mescla os anos em série contínua e gera `sistema_controle_mares/data/mares.json` e `sistema_controle_mares/data/mares.js`, validando calendário, dias da semana, alternância estrita `PM ↔ BM` e intervalos semidiurnos.

## Testes Automatizados

```bash
node sistema_controle_mares/tests/test_tide_engine.js
```
