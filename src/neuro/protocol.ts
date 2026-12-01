export type ForcePriority = 'low' | 'medium' | 'high' | 'critical';

export type NeuroSchemaPrimitiveType = 'string' | 'number' | 'integer' | 'boolean' | 'array' | 'object';

export interface NeuroJsonSchemaProperty {
  type: NeuroSchemaPrimitiveType;
  description?: string;
  enum?: Array<string | number | boolean>;
  minimum?: number;
  maximum?: number;
  items?: NeuroJsonSchemaProperty;
  properties?: Record<string, NeuroJsonSchemaProperty>;
  required?: string[];
}

export interface NeuroJsonSchema {
  type: 'object';
  description?: string;
  properties: Record<string, NeuroJsonSchemaProperty>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface NeuroActionDefinition {
  name: string;
  description: string;
  schema?: NeuroJsonSchema;
}

export type NeuroOutgoingMessage =
  | {
      command: 'startup';
      game: string;
    }
  | {
      command: 'context';
      game: string;
      data: {
        message: string;
        silent: boolean;
      };
    }
  | {
      command: 'actions/register';
      game: string;
      data: {
        actions: NeuroActionDefinition[];
      };
    }
  | {
      command: 'actions/unregister';
      game: string;
      data: {
        action_names: string[];
      };
    }
  | {
      command: 'actions/force';
      game: string;
      data: {
        state: string;
        query: string;
        ephemeral_context: boolean;
        priority?: ForcePriority;
        action_names: string[];
      };
    }
  | {
      command: 'action/result';
      game: string;
      data: {
        id: string;
        success: boolean;
        message: string;
      };
    }
  | {
      command: 'shutdown/ready';
      game: string;
    };

export type NeuroIncomingMessage =
  | {
      command: 'action';
      data: {
        id: string;
        name: string;
        data?: string | Record<string, unknown>;
      };
    }
  | {
      command: 'actions/reregister_all';
    }
  | {
      command: 'shutdown/graceful';
      data?: {
        wants_shutdown?: boolean;
      };
    }
  | {
      command: 'shutdown/immediate';
    }
  | {
      command: 'startup';
      data?: {
        characterId?: string;
        displayName?: string;
      };
    };

const FORBIDDEN_SCHEMA_KEYWORDS = new Set([
  '$ref',
  '$defs',
  'definitions',
  'oneOf',
  'anyOf',
  'allOf',
  'not',
  'patternProperties',
  'readOnly',
  'writeOnly',
]);

export function validateActionSchema(schema: Record<string, unknown>): string[] {
  const errors: string[] = [];

  if (schema.type !== 'object') {
    errors.push(`Root schema "type" must be "object", got "${String(schema.type)}".`);
  }

  if (schema.properties && schema.additionalProperties === undefined) {
    errors.push('Root schema with "properties" should set "additionalProperties: false".');
  }

  const walkSchema = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    const record = node as Record<string, unknown>;

    for (const key of Object.keys(record)) {
      if (FORBIDDEN_SCHEMA_KEYWORDS.has(key)) {
        errors.push(`Forbidden Neuro SDK schema keyword "${key}" at ${path}.`);
      }
    }

    if (record.properties && typeof record.properties === 'object' && !Array.isArray(record.properties)) {
      for (const [propName, propVal] of Object.entries(record.properties as Record<string, unknown>)) {
        walkSchema(propVal, `${path}.properties.${propName}`);
      }
    }

    if (record.items && typeof record.items === 'object') {
      walkSchema(record.items, `${path}.items`);
    }
  };

  walkSchema(schema, 'root');
  return errors;
}

export type ParamValidationResult =
  | { ok: true; params: Record<string, unknown> }
  | { ok: false; error: string };

export function parseAndValidateActionParams(
  rawData: string | Record<string, unknown> | undefined,
  schema?: NeuroJsonSchema,
): ParamValidationResult {
  let parsed: Record<string, unknown> = {};

  if (rawData !== undefined && rawData !== '') {
    if (typeof rawData === 'string') {
      try {
        const json = JSON.parse(rawData) as unknown;
        if (json === null || typeof json !== 'object' || Array.isArray(json)) {
          return { ok: false, error: 'Action data JSON must decode to an object.' };
        }
        parsed = json as Record<string, unknown>;
      } catch (err) {
        return {
          ok: false,
          error: `Malformed JSON in action data: ${err instanceof Error ? err.message : String(err)}`,
        };
      }
    } else if (typeof rawData === 'object' && rawData !== null && !Array.isArray(rawData)) {
      parsed = rawData;
    } else {
      return { ok: false, error: 'Action data must be a JSON object.' };
    }
  }

  if (!schema) {
    return { ok: true, params: parsed };
  }

  if (schema.required) {
    for (const reqField of schema.required) {
      if (parsed[reqField] === undefined || parsed[reqField] === null) {
        return { ok: false, error: `Missing required parameter "${reqField}".` };
      }
    }
  }

  for (const [key, value] of Object.entries(parsed)) {
    const propSchema = schema.properties?.[key];
    if (!propSchema || value === undefined || value === null) {
      continue;
    }

    const typeErr = checkPropertyValue(key, value, propSchema);
    if (typeErr) {
      return { ok: false, error: typeErr };
    }
  }

  return { ok: true, params: parsed };
}

function checkPropertyValue(
  key: string,
  value: unknown,
  prop: NeuroJsonSchemaProperty,
): string | null {
  switch (prop.type) {
    case 'string':
      if (typeof value !== 'string') {
        return `Parameter "${key}" must be a string.`;
      }
      break;
    case 'number':
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        return `Parameter "${key}" must be a finite number.`;
      }
      break;
    case 'integer':
      if (typeof value !== 'number' || !Number.isInteger(value)) {
        return `Parameter "${key}" must be an integer.`;
      }
      break;
    case 'boolean':
      if (typeof value !== 'boolean') {
        return `Parameter "${key}" must be a boolean.`;
      }
      break;
    case 'array':
      if (!Array.isArray(value)) {
        return `Parameter "${key}" must be an array.`;
      }
      break;
    case 'object':
      if (typeof value !== 'object' || Array.isArray(value)) {
        return `Parameter "${key}" must be an object.`;
      }
      break;
  }

  if (prop.enum && !prop.enum.includes(value as string | number | boolean)) {
    return `Parameter "${key}" must be one of: ${prop.enum.join(', ')}.`;
  }

  if (typeof value === 'number') {
    if (prop.minimum !== undefined && value < prop.minimum) {
      return `Parameter "${key}" must be >= ${prop.minimum} (got ${value}).`;
    }
    if (prop.maximum !== undefined && value > prop.maximum) {
      return `Parameter "${key}" must be <= ${prop.maximum} (got ${value}).`;
    }
  }

  return null;
}
