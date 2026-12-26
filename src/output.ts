import type { JiraError } from './core/types.js';

export type OutputFormat = 'json' | 'compact';

export function outputJson(data: unknown): void {
  console.log(JSON.stringify(data, null, 2));
}

/**
 * 플랫 객체를 `key: value` 로 간단히 렌더한다.
 */
export function outputCompact(data: unknown): void {
  if (
    data === null ||
    typeof data !== 'object' ||
    Array.isArray(data)
  ) {
    outputJson(data);
    return;
  }

  const entries = Object.entries(data as Record<string, unknown>);
  for (const [key, value] of entries) {
    if (value !== null && typeof value === 'object') {
      // 중첩은 JSON 으로 폴백
      console.log(`${key}: ${JSON.stringify(value)}`);
    } else {
      console.log(`${key}: ${value}`);
    }
  }
}

export function emit(data: unknown, format: OutputFormat): void {
  if (format === 'compact') {
    outputCompact(data);
  } else {
    outputJson(data);
  }
}

export function fail(error: JiraError): never {
  console.error(JSON.stringify(error, null, 2));
  process.exit(1);
}
