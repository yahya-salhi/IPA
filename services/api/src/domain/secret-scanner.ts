/**
 * Bounded high-confidence credential/secret scanner & redactor (ADR-09 Decision 3 §3.6–§3.7).
 *
 * Honest detection boundary: regex/pattern scanning catches high-confidence credential shapes
 * (API keys, private keys, Bearer/JWT tokens, credential-bearing DB URLs, session cookies,
 * env secret assignments) without ever echoing the detected secret in findings, logs, or errors.
 * It cannot catch every possible secret; operational secrets belong strictly outside free-text inputs.
 */

export type SecretCategory =
  | "pem_private_key"
  | "connection_string_credentials"
  | "provider_api_key"
  | "auth_bearer_header"
  | "session_cookie_or_jwt"
  | "env_secret_assignment";

export interface SecretScanFinding {
  category: SecretCategory;
  fieldPath: string;
}

export interface SecretScanResult {
  detected: boolean;
  findings: SecretScanFinding[];
}

interface SecretPatternRule {
  category: SecretCategory;
  pattern: RegExp;
}

const SECRET_PATTERN_RULES: readonly SecretPatternRule[] = [
  {
    category: "pem_private_key",
    pattern:
      /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----(?:(?:\r?\n[A-Za-z0-9+/= \t]+)+(?:\r?\n-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----)?|\r?\n-----END (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY-----)?/g,
  },
  {
    category: "connection_string_credentials",
    pattern:
      /\b(?:postgres(?:ql)?|mysql|mariadb|mongodb(?:\+srv)?|redis|rediss|amqp|amqps):\/\/[^:\s/@"']*:[^@\s"']+@[^\s"']+/gi,
  },
  {
    category: "provider_api_key",
    pattern:
      /\b(?:sk-or-v1-[A-Za-z0-9_-]{16,}|sk-ant-[A-Za-z0-9_-]{16,}|sk-proj-[A-Za-z0-9_-]{16,}|sk-[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,})\b/g,
  },
  {
    category: "auth_bearer_header",
    pattern:
      /(?:authorization\s*[:=]\s*bearer\s+[A-Za-z0-9._~+/=-]{16,}|\bbearer\s+[A-Za-z0-9._~+/=-]{24,})/gi,
  },
  {
    category: "session_cookie_or_jwt",
    pattern:
      /(?:\bipa_session\s*=\s*[^\s;"']{12,}|\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b)/g,
  },
  {
    category: "env_secret_assignment",
    pattern:
      /\b(?:SESSION_SECRET|OPENROUTER_API_KEY|OPENAI_API_KEY|ANTHROPIC_API_KEY|GEMINI_API_KEY|VLLM_API_KEY|API_KEY|API_SECRET|PRIVATE_KEY|ACCESS_TOKEN|REFRESH_TOKEN|CLIENT_SECRET|DATABASE_URL|MIGRATION_DATABASE_URL|API_DATABASE_URL|WORKER_DATABASE_URL|POSTGRES_PASSWORD|POSTGRES_API_PASSWORD|POSTGRES_WORKER_PASSWORD|SEED_FORMATEUR_PASSWORD|REDIS_PASSWORD)\s*[:=]\s*(?:"[^"\r\n]{8,}"|'[^'\r\n]{8,}'|[^\s"']{8,})/gi,
  },
];

const MAX_SCAN_DEPTH = 12;

function detectSecretCategoriesInString(text: string): SecretCategory[] {
  const matched: SecretCategory[] = [];
  for (const rule of SECRET_PATTERN_RULES) {
    rule.pattern.lastIndex = 0;
    if (rule.pattern.test(text)) {
      matched.push(rule.category);
    }
  }
  return matched;
}

function scanValueRecursive(
  value: unknown,
  fieldPath: string,
  depth: number,
  findings: SecretScanFinding[],
): void {
  if (depth > MAX_SCAN_DEPTH || value === null || value === undefined) {
    return;
  }

  if (typeof value === "string") {
    const categories = detectSecretCategoriesInString(value);
    for (const category of categories) {
      findings.push({ category, fieldPath: fieldPath || "root" });
    }
    return;
  }

  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) {
      scanValueRecursive(value[i], `${fieldPath}[${i}]`, depth + 1, findings);
    }
    return;
  }

  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of Object.keys(record).sort()) {
      const nextPath = fieldPath ? `${fieldPath}.${key}` : key;
      scanValueRecursive(record[key], nextPath, depth + 1, findings);
    }
  }
}

/**
 * Recursively scans structured inputs (`PlanGenerationInputs v1.0`) or validated AI outputs
 * (`PedagogicalPlanOutput v1.0`) for high-confidence credentials/secrets.
 *
 * NEVER returns, logs, or echoes matched secret substrings — only `{ category, fieldPath }`.
 */
export function scanForHighConfidenceSecrets(value: unknown, rootPath = ""): SecretScanResult {
  const findings: SecretScanFinding[] = [];
  scanValueRecursive(value, rootPath, 0, findings);
  return {
    detected: findings.length > 0,
    findings,
  };
}

/**
 * Replaces high-confidence credential/secret patterns in log/error strings with `[REDACTED_SECRET]`.
 */
export function scrubSecretsInString(text: string): string {
  let scrubbed = text;
  for (const rule of SECRET_PATTERN_RULES) {
    rule.pattern.lastIndex = 0;
    scrubbed = scrubbed.replace(rule.pattern, "[REDACTED_SECRET]");
  }
  return scrubbed;
}
