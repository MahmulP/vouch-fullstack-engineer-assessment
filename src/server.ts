import { buildApp } from './app.ts'
import { claudeInterpreter } from './claude.ts'

const app = await buildApp(claudeInterpreter(process.env.CLAUDE_MODEL ?? 'claude-opus-5-6'))
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT ?? 3000) })
