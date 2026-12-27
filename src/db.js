import {Pool} from "pg";

const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    connectionTimeoutMillis: 2000,
})

// pool.on("connect", () => {
//     console.log(`DB is connected at port ${process.env.PORT}`);
// })

pool.on("error", (err) => {
    console.error(`Error in connection with DB: ${err}`);
})

async function closePool(){
    await pool.end();
}

export {pool, closePool};