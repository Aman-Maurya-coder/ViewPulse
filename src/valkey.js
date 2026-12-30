import {Redis} from "ioredis";

const valkey = new Redis({
    host: process.env.VALKEY_HOST || "127.0.0.1",
    port: Number(process.env.VALKEY_PORT) || 6379,
    enableOfflineQueue: false,
    maxRetriesPerRequest: 1,
    commandTimeout: 300,
    connectTimeout: 500,
})

valkey.on("error", (err) => {
    console.error(err);
})

async function closeCache(){
    try {
        await valkey.quit();
    } catch (err) {
        valkey.disconnect();
    }
}

export {valkey, closeCache};