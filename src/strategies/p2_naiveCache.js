import { valkey } from "../valkey.js";
import { pool } from "../db.js";
import { buildPostKey, POSTS_TTL } from "../keys.js";
import { formatResult } from "../utils.js";

async function getPostWithNaiveCache(id) {
    const post = buildPostKey(id);
    let cacheError = false;
    try {
        const postData = await valkey.get(post);
        if (postData != null) {
            return formatResult(JSON.parse(postData), {
                source: "cache",
                dbHit: false,
                cacheHit: true,
            });
        }
    } catch (err) {
        cacheError = true;
    }
    const dbPost = await pool.query(
        "Select id, title, content, author, views, created_at from posts where id=$1",
        [id],
    );
    if (dbPost.rowCount === 0) {
        return formatResult(null, {
            source: "db",
            dbHit: true,
            cacheHit: false,
            cacheError,
        });
    }
    try {
        await valkey.set(post, JSON.stringify(dbPost.rows[0]), "EX", POSTS_TTL);
    } catch (err) {
        cacheError = true;
    }
    return formatResult(dbPost.rows[0], {
        source: "db",
        dbHit: true,
        cacheHit: false,
        cacheError,
    });
}


export default getPostWithNaiveCache;