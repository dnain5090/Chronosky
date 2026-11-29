import { spawn } from 'node:child_process';

const args = process.argv.slice(2).filter(arg => arg !== '--strictPort');
const python = spawn('.venv/bin/python', ['-m', 'uvicorn', 'app:app', ...args], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => python.kill(signal));
python.on('exit', code => process.exit(code ?? 0));
