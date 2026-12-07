import { resolve } from 'node:path';
import { createApp } from './app.ts';
import { Db } from './db.ts';

const root = resolve(import.meta.dirname, '../..');
const csvPath = process.env.ORDERS_CSV ?? resolve(root, 'data/sample-orders.csv');
const dbPath = process.env.DB_PATH ?? resolve(root, 'server/var/app.db');
const port = Number(process.env.PORT ?? 3001);

const app = createApp({ csvPath, db: new Db(dbPath), staticDir: resolve(root, 'web/dist') });
app.listen(port, () => console.log(`API listening on http://localhost:${port} (orders: ${csvPath}, db: ${dbPath})`));
