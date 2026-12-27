INSERT INTO posts (title, content, author)
SELECT 'Post #' || i,
  repeat('Some body text. ', 50),
  'author_' || (i % 100)
FROM generate_series(1, 10000) AS gs(i);