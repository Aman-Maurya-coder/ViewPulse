import { valkey } from "../valkey.js";
import { pool } from "../db.js";
import { buildPostKey, POSTS_TTL } from "../keys.js";
import { formatResult } from "../utils.js";

const inFlight = new Map();


async function getPostWithSingleFlight(id){
    const postKey = buildPostKey(id);
    let readCacheError = false;
    let postData = null;
    try {
        postData = await valkey.get(postKey);
    } catch (err) {
        readCacheError = true;
    }
    if(postData != null){
        return formatResult(JSON.parse(postData), {
            source: "cache",
            dbHit: false,
            cacheHit: true,
            cacheError: readCacheError
        });
    }
    const inFlightPromise = inFlight.get(id);
    if(inFlightPromise === undefined){
        const promise = getPostData(id).finally(() => inFlight.delete(id));
        inFlight.set(id, promise);
        const {post, cacheError} = await promise;
        return formatResult(post, {
            source: "db",
            dbHit: true,
            cacheHit: false,
            cacheError: cacheError || readCacheError,
            coalesced: false
        }) 
    }
    const {post, cacheError} = await inFlightPromise;
    return formatResult(post, {
        source: "db",
        dbHit: false,
        cacheHit: false,
        cacheError: cacheError || readCacheError,
        coalesced: true
    }) 
}

async function getPostData(id){
    let cacheError = false;
    const postData = await pool.query("SELECT id, title, content, author, views, created_at FROM posts WHERE id = $1", [id]);
    if(postData.rowCount === 1){
        try {
            const postKey = buildPostKey(id);
            await valkey.set(postKey, JSON.stringify(postData.rows[0]), "EX", POSTS_TTL);
        } catch (err) {
            cacheError = true;
        }

        return {
            post: postData.rows[0],
            cacheError
        }
    }
    return {
        post: null,
        cacheError
    }
} 

export default getPostWithSingleFlight;
