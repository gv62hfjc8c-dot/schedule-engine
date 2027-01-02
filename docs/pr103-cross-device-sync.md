# PR103 — Sincronização Mac ↔ iPhone (ensaio privado)

A arquitetura mantém o motor de scheduling e o certificador separados da
persistência. A cloud replica **apenas** as chaves validadas pelo backup local:
empresa, equipa, funcionamento, início do planeamento e propostas mensais.

## Ativação no projeto Supabase existente

1. Confirmar que o projeto `schedule-engine` está saudável e que o SQL
   Editor permite executar `select 1;`. Não aplicar migrações se a
   conectividade estiver incerta.
2. Rever e executar `supabase/migrations/20270102120000_cloud_snapshots.sql`
   no projeto existente. Não criar um segundo projeto.
3. Verificar no SQL Editor:
   ```sql
   select relrowsecurity from pg_class
   where oid='public.schedule_engine_cloud_snapshots'::regclass;
   select grantee,privilege_type
   from information_schema.role_table_grants
   where table_schema='public'
     and table_name='schedule_engine_cloud_snapshots';
   ```
   RLS deve estar ativo; nem `anon` nem `authenticated` devem
   ter SELECT/INSERT/UPDATE. O Worker, não o navegador, é o único cliente
   autorizado a usar uma chave secreta.

## Cloudflare Worker original

Configurar duas secrets na **mesma conta** e Worker já existente:

```bash
npx --yes wrangler@4 secret put SUPABASE_PROJECT_URL --name schedule-engine-private
npx --yes wrangler@4 secret put SUPABASE_SECRET_KEY --name schedule-engine-private
```

Para `SUPABASE_PROJECT_URL`, introduzir o Project URL da instância Supabase
(ex.: `https://<project-ref>.supabase.co`); para a segunda, uma chave
`sb_secret_...` da API do projeto (ou legacy service-role JWT). **Nunca**
usar a chave pública como chave de servidor, copiar a chave para chat/repo,
nem adicionar `VITE_...` com segredos.

**Só publicar após** `npm test && npm run build` passarem no Mac.
O `wrangler.jsonc` mantém o Worker e domínio privados originais:

```bash
npx --yes wrangler@4 deploy --config wrangler.jsonc
```

## Ensaio de sincronização

1. **No Mac**, exportar um backup JSON e confirmar que contém a configuração
   pretendida. Entrar na aplicação e abrir Configuração > Sincronização de
   dados > **Iniciar sincronização**. Deve surgir revisão cloud 1.
2. **No iPhone**, abrir o mesmo endereço e autenticar com a mesma conta
   GitHub. Ao iniciar o React, um navegador sem dados locais recupera a
   revisão cloud automaticamente. Validar nomes, equipa, horas e calendário.
3. Alterar um valor de ensaio no iPhone, **Guardar** e esperar o estado
   Sincronizado. No Mac, recarregar e verificar que o valor foi recebido.
4. **Conflito**: abrir duas sessões na mesma revisão, alterar em ambas.
   A segunda gravação não pode apagar a primeira; a UI deve pedir decisão
   explícita. Fazer backup antes de substituir qualquer versão.
5. Simular API indisponível: os dados locais não podem ser substituídos nem
   declarados como sincronizados; a sincronização deve recuperar depois.

## Garantias e limites

- A autorização usa o identificador numérico GitHub presente na sessão
  HMAC do Worker. O identificador nunca vem do corpo do pedido.
- Apenas a API do Worker possui o segredo de Supabase. CSRF, content type,
  formato e tamanho do payload são verificados.
- A revisão de todo o snapshot é atualizada por POST inicial com chave única
  ou PATCH condicionado à revisão anterior; sem `last write wins`.
- Não há sincronização em tempo real: atualiza ao guardar e ao
  abrir/atualizar a aplicação. Divergências exigem decisão.
- Conflitos operacionais entre duas sessões editando o MESMO mês continuarão
  a ser protegidos pela revisão do snapshot e pelo controlo de revisão do
  rascunho local.
- Não se altera nem migra automaticamente nenhuma tabela antiga de aprovação.
- Continua um **ensaio de uma conta GitHub autorizada**. Empresas multi-conta
  e permissões por utilizador exigem modelo próprio, nunca partilha da
  service key no frontend.
