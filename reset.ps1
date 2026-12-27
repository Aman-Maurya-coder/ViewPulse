Write-Host "Resetting Postgres views..." -ForegroundColor Cyan
docker exec viewpulse_pg psql -U admin -d viewpulse -c "UPDATE posts SET views = 0 WHERE views > 0;"

Write-Host "Flushing Valkey..." -ForegroundColor Cyan
docker exec viewpulse_valkey valkey-cli FLUSHALL

Write-Host "Verifying state..." -ForegroundColor Green
docker exec viewpulse_pg psql -U admin -d viewpulse -c "SELECT COUNT(*) AS total_posts, SUM(views) AS total_views FROM posts;"