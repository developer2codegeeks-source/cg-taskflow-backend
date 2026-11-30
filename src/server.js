import app from './app.js';
import { env } from './config/env.js';

app.listen(env.port, () => {
  console.log(`Auth & Profile API running at http://localhost:${env.port}`);
});
