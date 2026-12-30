import { buildApp } from './app.ts'
import { llmInterpreter } from './llm.ts'

const { OPENAI_MODEL, PORT = '3000' } = process.env
if (!OPENAI_MODEL) throw new Error('Set OPENAI_MODEL.')

const app = await buildApp(llmInterpreter(OPENAI_MODEL))
await app.listen({ host: '0.0.0.0', port: Number(PORT) })
