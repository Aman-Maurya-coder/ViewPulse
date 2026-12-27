import { pool } from "../db.js";
import { formatResult } from "../utils.js";

async function getPost(id){
    const post = await pool.query("update posts set views=views + 1 where id = $1 RETURNING id, title, content, author, views, created_at", [id]);
    return formatResult(post.rows[0], {
        source: "db",
        dbHit: true,
        cacheHit: false,
    });
}


export default getPost;