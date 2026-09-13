# Object storage S3 sem cartão para o ambiente controlado

Data: 01/09/2026

## Decisão

O Pulso deixa de depender do Cloudflare R2 para mídia bruta. O runtime usa diretamente a API S3 por `@aws-sdk/client-s3` e recebe endpoint, região, bucket e credenciais por configuração. Backblaze B2 é o padrão do ambiente controlado.

Isso não cria uma camada própria de providers. O backend continua usando `S3Client`, `PutObjectCommand` e `DeleteObjectCommand`. A mudança remove apenas a validação específica do domínio do R2.

## Evidência oficial

Backblaze B2:

- cadastro: https://www.backblaze.com/sign-up/cloud-storage
  - a página informa `No credit card required`;
- preços: https://www.backblaze.com/cloud-storage/pricing
  - a página informa que os primeiros 10 GB de storage são gratuitos;
- API S3 compatível: https://www.backblaze.com/docs/cloud-storage-s3-compatible-api
  - a documentação informa compatibilidade com a sintaxe S3;
- AWS SDK JavaScript v3: https://www.backblaze.com/docs/cloud-storage-use-the-aws-sdk-for-javascript-v3-with-backblaze-b2
  - a documentação usa `S3Client` e orienta copiar o endpoint dos detalhes do bucket e usar a região correspondente.

Supabase Storage também foi verificado como alternativa S3 compatível, mas o B2 foi escolhido para o ambiente controlado por oferecer 10 GB gratuitos e declarar explicitamente no cadastro que não exige cartão.

## Contrato operacional

Variáveis do backend:

```text
OBJECT_STORAGE_ACCESS_KEY_ID
OBJECT_STORAGE_SECRET_ACCESS_KEY
OBJECT_STORAGE_BUCKET
OBJECT_STORAGE_REGION
OBJECT_STORAGE_ENDPOINT
```

Regras:

- endpoint obrigatoriamente HTTPS;
- bucket privado;
- credenciais somente no Railway/cofre operacional;
- chave restrita ao bucket e às operações necessárias;
- bytes brutos nunca entram em coluna PostgreSQL;
- retenção de mídia bruta continua em 30 dias após encerramento da oportunidade;
- `SALES_WORKER_ENABLED=false` até o smoke controlado autorizado.
