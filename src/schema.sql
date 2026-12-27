CREATE TABLE IF NOT EXISTS posts (
    id BIGSERIAL primary key,
    title varchar(240) not null,
    content text not null,
    author text not null,
    views BIGINT not null default 0,
    created_at TIMESTAMPTZ not null default now(),
    CONSTRAINT chk_views_non_negative CHECK (views >= 0),
    CONSTRAINT chk_title_not_empty CHECK (length(trim(title)) > 0)
);

