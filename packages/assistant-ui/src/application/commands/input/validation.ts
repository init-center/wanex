import type { CommandInputControl, CommandInputIssueMessage } from "./model.js"

export interface CommandInputDraftIssue {
  readonly path: string
  readonly message: string
  readonly presentation?: CommandInputIssueMessage
}

export interface CommandInputPresentedDraftIssue extends CommandInputDraftIssue {
  readonly presentation: CommandInputIssueMessage
}

export function validateCommandInputDraft(
  control: CommandInputControl,
  value: unknown
): readonly CommandInputDraftIssue[] {
  return validateCommandInputDraftWithMessages(control, value).map(({ path, message }) => ({ path, message }))
}

export function validateCommandInputDraftWithMessages(
  control: CommandInputControl,
  value: unknown
): readonly CommandInputPresentedDraftIssue[] {
  const issues: CommandInputPresentedDraftIssue[] = []
  validateControl(control, value, issues)
  return issues
}

function validateControl(
  control: CommandInputControl,
  value: unknown,
  issues: CommandInputPresentedDraftIssue[]
): void {
  switch (control.kind) {
    case "object": {
      if (!isRecord(value)) {
        issues.push(issue(control, "must be an object", "objectType"))
        return
      }
      const names = Object.keys(value)
      if (names.length < control.minProperties) {
        issues.push(boundedIssue(control, `requires at least ${control.minProperties} fields`, "minProperties", control.minProperties))
      }
      if (names.length > control.maxProperties) {
        issues.push(boundedIssue(control, `accepts at most ${control.maxProperties} fields`, "maxProperties", control.maxProperties))
      }
      const known = new Set(control.properties.map(controlName))
      for (const name of names) {
        if (!known.has(name)) {
          issues.push({ path: joinPointer(control.path, name), message: "is not accepted", presentation: { code: "additionalProperty", params: {} } })
        }
      }
      for (const property of control.properties) {
        const name = controlName(property)
        if (!Object.hasOwn(value, name)) {
          if (property.required) issues.push(issue(property, "is required", "required"))
          continue
        }
        validateControl(property, value[name], issues)
      }
      return
    }
    case "array": {
      if (!Array.isArray(value)) {
        issues.push(issue(control, "must be a list", "arrayType"))
        return
      }
      if (value.length < control.minItems) {
        issues.push(boundedIssue(control, `requires at least ${control.minItems} items`, "minItems", control.minItems))
      }
      if (value.length > control.maxItems) {
        issues.push(boundedIssue(control, `accepts at most ${control.maxItems} items`, "maxItems", control.maxItems))
      }
      if (
        control.uniqueItems &&
        new Set(value.map(canonicalJson)).size !== value.length
      ) {
        issues.push(issue(control, "must contain unique items", "uniqueItems"))
      }
      value.forEach((item, index) => {
        validateControl(
          { ...control.item, path: replaceArrayIndex(control.item.path, index) },
          item,
          issues
        )
      })
      return
    }
    case "string": {
      if (typeof value !== "string") {
        issues.push(issue(control, "must be text", "stringType"))
        return
      }
      const length = [...value].length
      if (control.minLength !== undefined && length < control.minLength) {
        issues.push(boundedIssue(control, `must contain at least ${control.minLength} characters`, "minLength", control.minLength))
      }
      if (control.maxLength !== undefined && length > control.maxLength) {
        issues.push(boundedIssue(control, `must contain at most ${control.maxLength} characters`, "maxLength", control.maxLength))
      }
      if (control.options !== undefined && !control.options.includes(value)) {
        issues.push(issue(control, "must be an allowed value", "enum"))
      }
      return
    }
    case "number":
    case "integer": {
      if (
        typeof value !== "number" ||
        !Number.isFinite(value) ||
        (control.kind === "integer" && !Number.isInteger(value))
      ) {
        issues.push(issue(control, `must be a ${control.kind}`, control.kind === "integer" ? "integerType" : "numberType"))
        return
      }
      if (control.minimum !== undefined && value < control.minimum) {
        issues.push(boundedIssue(control, `must be at least ${control.minimum}`, "minimum", control.minimum))
      }
      if (control.maximum !== undefined && value > control.maximum) {
        issues.push(boundedIssue(control, `must be at most ${control.maximum}`, "maximum", control.maximum))
      }
      if (control.exclusiveMinimum !== undefined && value <= control.exclusiveMinimum) {
        issues.push(boundedIssue(control, `must be greater than ${control.exclusiveMinimum}`, "exclusiveMinimum", control.exclusiveMinimum))
      }
      if (control.exclusiveMaximum !== undefined && value >= control.exclusiveMaximum) {
        issues.push(boundedIssue(control, `must be less than ${control.exclusiveMaximum}`, "exclusiveMaximum", control.exclusiveMaximum))
      }
      if (control.options !== undefined && !control.options.includes(value)) {
        issues.push(issue(control, "must be an allowed value", "enum"))
      }
      return
    }
    case "boolean":
      if (typeof value !== "boolean") {
        issues.push(issue(control, "must be true or false", "booleanType"))
      } else if (control.options !== undefined && !control.options.includes(value)) {
        issues.push(issue(control, "must be an allowed value", "enum"))
      }
  }
}

function issue(
  control: CommandInputControl,
  message: string,
  code: Exclude<CommandInputIssueMessage["code"], "additionalProperty" | BoundIssueCode>
): CommandInputPresentedDraftIssue {
  return {
    path: control.path,
    message: `${control.label} ${message}`,
    presentation: { code, params: { label: control.label }, ...labelMessage(control) }
  }
}

type BoundIssueCode = Extract<CommandInputIssueMessage, { readonly params: { readonly limit: number } }>["code"]

function boundedIssue(
  control: CommandInputControl,
  message: string,
  code: BoundIssueCode,
  limit: number
): CommandInputPresentedDraftIssue {
  return {
    path: control.path,
    message: `${control.label} ${message}`,
    presentation: { code, params: { label: control.label, limit }, ...labelMessage(control) }
  }
}

function labelMessage(control: CommandInputControl): Pick<CommandInputControl, "labelMessage"> {
  return control.labelMessage === undefined ? {} : { labelMessage: control.labelMessage }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function controlName(control: CommandInputControl): string {
  const segment = control.path.split("/").at(-1) ?? ""
  return segment.replaceAll("~1", "/").replaceAll("~0", "~")
}

function joinPointer(path: string, segment: string): string {
  const escaped = segment.replaceAll("~", "~0").replaceAll("/", "~1")
  return path === "/" ? `/${escaped}` : `${path}/${escaped}`
}

function replaceArrayIndex(path: string, index: number): string {
  return path.replace(/\/0(?=\/|$)/, `/${index}`)
}

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(",")}]`
  if (isRecord(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalJson(value[key])}`)
      .join(",")}}`
  }
  return JSON.stringify(value) ?? "undefined"
}
