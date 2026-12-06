import { config } from 'zod'

// A CSP de produção não permite eval/new Function. O zod v4 testa `new Function` ao construir
// schemas de objeto (compilação JIT); o modo jitless evita o teste e a violação de CSP.
// Este módulo deve ser o primeiro import de main.tsx (os schemas são criados na carga dos módulos).
config({ jitless: true })
