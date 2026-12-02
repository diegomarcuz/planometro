-- Planômetro: estrutura do banco (Postgres/Neon). Pode rodar quantas vezes quiser.
--
-- Princípio: nada é apagado nem sobrescrito. Cada carga da ANS é registrada em `cargas`.
-- Nas tabelas de dados, cada linha vale de `carga_inicio` até `carga_fim` (NULL = vale hoje).
-- Se a ANS muda um número antigo, a versão anterior é fechada e a nova entra com outra carga.

CREATE TABLE IF NOT EXISTS cargas (
    id              BIGSERIAL PRIMARY KEY,
    iniciada_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
    concluida_em    TIMESTAMPTZ,
    status          TEXT NOT NULL DEFAULT 'em_andamento' CHECK (status IN ('em_andamento', 'concluida', 'falhou')),
    origem          TEXT NOT NULL,
    igr_competencia TEXT,
    arquivos        JSONB NOT NULL DEFAULT '{}'::jsonb,   -- nome -> {url, sha256, bytes}
    resumo          JSONB NOT NULL DEFAULT '{}'::jsonb    -- linhas novas, alteradas e removidas por tabela
);

CREATE TABLE IF NOT EXISTS igr (
    registro                 CHAR(6) NOT NULL,
    competencia              CHAR(7) NOT NULL,
    cobertura                TEXT NOT NULL,
    razao_social             TEXT,
    porte                    TEXT,
    igr                      NUMERIC,
    reclamacoes              NUMERIC,
    beneficiarios            NUMERIC,
    competencia_beneficiario CHAR(7),
    atualizado_ans           DATE,
    carga_inicio             BIGINT NOT NULL REFERENCES cargas(id),
    carga_fim                BIGINT REFERENCES cargas(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS igr_vigente ON igr (registro, competencia, cobertura) WHERE carga_fim IS NULL;

CREATE TABLE IF NOT EXISTS operadoras (
    registro           CHAR(6) NOT NULL,
    cnpj               TEXT,
    razao_social       TEXT,
    nome_fantasia      TEXT,
    modalidade         TEXT,
    cidade             TEXT,
    uf                 TEXT,
    registro_ans_desde DATE,
    carga_inicio       BIGINT NOT NULL REFERENCES cargas(id),
    carga_fim          BIGINT REFERENCES cargas(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS operadoras_vigente ON operadoras (registro) WHERE carga_fim IS NULL;

CREATE TABLE IF NOT EXISTS idss (
    registro     CHAR(6) NOT NULL,
    ano          SMALLINT NOT NULL,
    ano_base     SMALLINT,
    idss         NUMERIC,
    carga_inicio BIGINT NOT NULL REFERENCES cargas(id),
    carga_fim    BIGINT REFERENCES cargas(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS idss_vigente ON idss (registro, ano) WHERE carga_fim IS NULL;

CREATE TABLE IF NOT EXISTS reajuste (
    registro       CHAR(6) NOT NULL,
    ciclo          SMALLINT NOT NULL,
    tipo           TEXT NOT NULL,
    pct_unico      NUMERIC,
    pct_ambulatorial NUMERIC,
    pct_hosp_sem_obst NUMERIC,
    pct_hosp_com_obst NUMERIC,
    contratos      NUMERIC,
    beneficiarios  NUMERIC,
    carga_inicio   BIGINT NOT NULL REFERENCES cargas(id),
    carga_fim      BIGINT REFERENCES cargas(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS reajuste_vigente ON reajuste (registro, ciclo, tipo) WHERE carga_fim IS NULL;

-- Reclamações NIP agregadas: por operadora, mês e dimensão (assunto, uf, resposta).
CREATE TABLE IF NOT EXISTS nip (
    registro     CHAR(6) NOT NULL,
    mes          CHAR(7) NOT NULL,
    dimensao     TEXT NOT NULL CHECK (dimensao IN ('assunto', 'uf', 'resposta')),
    valor        TEXT NOT NULL,
    n            INTEGER NOT NULL,
    carga_inicio BIGINT NOT NULL REFERENCES cargas(id),
    carga_fim    BIGINT REFERENCES cargas(id)
);
CREATE UNIQUE INDEX IF NOT EXISTS nip_vigente ON nip (registro, mes, dimensao, valor) WHERE carga_fim IS NULL;
CREATE INDEX IF NOT EXISTS nip_mes ON nip (mes) WHERE carga_fim IS NULL;

-- ---------------------------------------------------------------- formulário "reportar erro"
-- Nenhum dado pessoal: sem nome, e-mail ou IP. Só o relato.
CREATE TABLE IF NOT EXISTS reportes (
    id         BIGSERIAL PRIMARY KEY,
    criado_em  TIMESTAMPTZ NOT NULL DEFAULT now(),
    tipo       TEXT NOT NULL CHECK (tipo IN ('numero_errado', 'operadora_faltando', 'nome_errado', 'site_com_problema', 'sugestao', 'outro')),
    registro   CHAR(6) CHECK (registro ~ '^[0-9]{6}$'),
    pagina     TEXT CHECK (char_length(pagina) <= 200),
    mensagem   TEXT NOT NULL CHECK (char_length(mensagem) BETWEEN 10 AND 2000),
    status     TEXT NOT NULL DEFAULT 'novo' CHECK (status IN ('novo', 'em_analise', 'corrigido', 'descartado'))
);

-- Limite de envios: a chave é um HMAC do IP calculado na função da Vercel (o IP nunca chega aqui).
CREATE TABLE IF NOT EXISTS limite_envio (
    chave    TEXT NOT NULL,
    janela   TIMESTAMPTZ NOT NULL,
    contagem INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (chave, janela)
);

-- Única porta de entrada do formulário. Roda com os direitos do dono, então o usuário
-- do formulário não precisa (e não tem) permissão em nenhuma tabela.
CREATE OR REPLACE FUNCTION registrar_reporte(p_chave TEXT, p_tipo TEXT, p_registro TEXT, p_pagina TEXT, p_mensagem TEXT)
RETURNS TEXT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_janela TIMESTAMPTZ := date_trunc('hour', now());
    v_total  INTEGER;
BEGIN
    IF p_chave IS NULL OR char_length(p_chave) <> 64 OR p_chave !~ '^[0-9a-f]{64}$' THEN
        RETURN 'invalido';
    END IF;
    DELETE FROM limite_envio WHERE janela < now() - INTERVAL '1 day';
    INSERT INTO limite_envio (chave, janela, contagem) VALUES (p_chave, v_janela, 1)
        ON CONFLICT (chave, janela) DO UPDATE SET contagem = limite_envio.contagem + 1
        RETURNING contagem INTO v_total;
    IF v_total > 5 THEN
        RETURN 'limite';
    END IF;
    INSERT INTO reportes (tipo, registro, pagina, mensagem)
        VALUES (p_tipo, NULLIF(p_registro, ''), NULLIF(p_pagina, ''), p_mensagem);
    RETURN 'ok';
EXCEPTION WHEN check_violation OR string_data_right_truncation OR invalid_text_representation THEN
    RETURN 'invalido';
END;
$$;

REVOKE ALL ON FUNCTION registrar_reporte(TEXT, TEXT, TEXT, TEXT, TEXT) FROM PUBLIC;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'formulario') THEN
        EXECUTE 'REVOKE ALL ON ALL TABLES IN SCHEMA public FROM formulario';
        EXECUTE 'REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM formulario';
        EXECUTE 'GRANT USAGE ON SCHEMA public TO formulario';
        EXECUTE 'GRANT EXECUTE ON FUNCTION registrar_reporte(TEXT, TEXT, TEXT, TEXT, TEXT) TO formulario';
    END IF;
END
$$;

-- Envios de teste automatizado usam o prefixo TESTE-SEGURANCA e são descartados a cada carga.
DELETE FROM reportes WHERE mensagem LIKE 'TESTE-SEGURANCA%';
