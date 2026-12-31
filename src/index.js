import express from "express";

import { closePool, pool } from "./db.js";
import { closeCache, valkey } from "./valkey.js";

import getPost from "./strategies/p1_dbOnly.js";
import getPostWithNaiveCache from "./strategies/p2_naiveCache.js";
import getPostWithSingleFlight from "./strategies/p3_singleflight.js";

let activeMode = "p1";
let isShuttingDown = false;
const strats = {
    "p1": getPost,
    "p2": getPostWithNaiveCache,
    "p3": getPostWithSingleFlight
}
const MAX_BIGINT = 9223372036854775807n;


// for vs code auto-completion
/**
 * @template {Record<string, number>} T
 * @param {T} initialValues
 * @returns {T & { reset(): void }}
 */
function createMetrics(initialValues) {
    const metrics = { ...initialValues };

    Object.defineProperty(metrics, 'reset', {
    value() {
        Object.assign(this, initialValues);
    },
    enumerable: false // Hides 'reset' from loops and Object.keys()
    });

    return metrics;
}

const metrics = createMetrics({
    totalRequests: 0,
    dbHits: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheErrors: 0,
    coalesced: 0,
    notFound: 0,
    errors: 0
});


const app = express();

app.use(express.json());

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);

app.get("/health",async (req, res) => {
    let dbUp = true;
    let cacheUp = true;
    try {
        await pool.query("Select 1");
    } catch (err) {
        dbUp = false;
    }

    try {
        const cacheStatus = await valkey.ping();
        if(cacheStatus !== "PONG"){
            cacheUp = false;
        }
    } catch (err) {
        cacheUp = false;
    }
    
    if(dbUp && cacheUp){
        return res.status(200).json({"status": "Healthy"});
    }
    if(dbUp){
        return res.status(200).json({"status": "Degraded", "db": "OK", "cache": "DOWN"});
    } else if(cacheUp) {
        return res.status(503).json({"status": "Degraded", "db": "DOWN", "cache": "OK"});
    } else{
        return res.status(503).json({"status": "Degraded", "db": "DOWN", "cache": "DOWN"});
    }
})

app.get("/posts/:id", async (req, res) => {
    const id = req.params.id;

    if(!/^[1-9]\d*$/.test(id)){
        return res.status(400).json({message: "Bad Request"});
    }
    if (BigInt(id) > MAX_BIGINT) {
        return res.status(400).json({ message: "Bad Request" });
    }
    try {
        metrics.totalRequests++;
        const response = await strats[activeMode](id);
        
        if(response){
            if(response.meta.dbHit){
                metrics.dbHits++;
            }
            if(response.meta.cacheHit){
                metrics.cacheHits++;
            }else if(response.meta.cacheHit === false){
                metrics.cacheMisses++;
            }
            if(response.meta.cacheError){
                metrics.cacheErrors++;
            }
            if(response.meta.coalesced){
                metrics.coalesced++;
            }
            if(response.status === 404){
                metrics.notFound++;
            }
        }

        return res.status(response.status).send(response);
    } catch (err) {
        // console.error(err);
        metrics.errors++;
        return res.status(500).json({"message": "Something went wrong"});
    }
})

app.get("/dev/metrics", (req, res) => {
    return res.status(200).json({activeMode, ...metrics});
})

app.post("/dev/metrics/reset", (req, res) => {
    metrics.reset();

    return res.status(200).json({activeMode, ...metrics});
})

app.post("/dev/mode", (req, res) => {
    const {mode} = req.body;
    if(Object.hasOwn(strats, mode)){
        activeMode = mode;
        return res.status(200).json({activeMode});
    } else {
        return res.status(400).json({"message": Object.keys(strats)});
    }
})


const server = app.listen(process.env.PORT, () => {
    console.log(`Server is running at port ${process.env.PORT}`);
})
server.on("error", (err) => console.error("Server error:", err));

async function shutdown(){
    if(isShuttingDown){
        return;
    }
    console.log("Shutdown started");
    isShuttingDown = true;
    server.close(async (err) => {
        try {
            if(err) console.error(err);
            await closeCache();
            await closePool();
            console.log("Shutdown complete");
            process.exit(0);
        } catch (err) {
            process.exit(1);
        }
    });
    
}
