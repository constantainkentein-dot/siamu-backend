import { applyDecorators } from '@nestjs/common';
import { ApiBody, ApiHeader, type ApiBodyOptions } from '@nestjs/swagger';
import { z, type ZodType } from 'zod';

type ApiBodySchemaHost = Extract<ApiBodyOptions, { schema: unknown }>;
type SwaggerSchemaObject = ApiBodySchemaHost['schema'];
type SwaggerExamplesObject = ApiBodySchemaHost['examples'];

/**
 * Converts a Zod v4 schema into an OpenAPI 3.0 SchemaObject for @nestjs/swagger.
 */
export function zodToOpenApiSchema(schema: ZodType): SwaggerSchemaObject {
  return z.toJSONSchema(schema, {
    target: 'openapi-3.0',
    io: 'input',
    unrepresentable: 'any',
  }) as unknown as SwaggerSchemaObject;
}

export function ApiZodBody(
  schema: ZodType,
  options?: { description?: string; examples?: SwaggerExamplesObject },
) {
  return applyDecorators(
    ApiBody({
      schema: zodToOpenApiSchema(schema),
      description: options?.description,
      examples: options?.examples,
    }),
  );
}

export function ApiIdempotencyHeader() {
  return applyDecorators(
    ApiHeader({
      name: 'Idempotency-Key',
      required: true,
      description:
        'Kunci unik idempotensi (mis. UUID v4) untuk mencegah mutasi ganda',
      schema: {
        type: 'string',
        example: '550e8400-e29b-41d4-a716-446655440000',
      },
    }),
  );
}

export function ApiIfMatchHeader() {
  return applyDecorators(
    ApiHeader({
      name: 'If-Match',
      required: true,
      description:
        'Versi data saat ini untuk optimistic locking (mis. "1" atau W/"1")',
      schema: {
        type: 'string',
        example: '1',
      },
    }),
  );
}

export function ApiAgentRunHeader() {
  return applyDecorators(
    ApiHeader({
      name: 'x-agent-run-id',
      required: false,
      description: 'Opsional: ID run agen bila mutasi dipicu oleh run agen',
      schema: {
        type: 'string',
        format: 'uuid',
      },
    }),
  );
}
