import SwaggerParser from "@apidevtools/swagger-parser";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import axios from "axios";
import type { OpenAPIV3 } from "openapi-types";

const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
  endpoint: string;
  method: string;
  statusCode: number;
}

export interface ValidationError {
  type: "schema" | "status" | "header" | "missing";
  message: string;
  path?: string;
  expected?: any;
  received?: any;
}

export class APIContractValidator {
  private spec: OpenAPIV3.Document | null = null;
  private baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  async loadSpec(specPath: string): Promise<void> {
    try {
      this.spec = (await SwaggerParser.validate(specPath)) as OpenAPIV3.Document;
    } catch (error) {
      throw new Error(`Failed to load OpenAPI spec: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  async validateEndpoint(
    path: string,
    method: string,
    requestData?: any,
    headers?: Record<string, string>
  ): Promise<ValidationResult> {
    if (!this.spec) {
      throw new Error("OpenAPI spec not loaded. Call loadSpec() first.");
    }

    const errors: ValidationError[] = [];
    const normalizedMethod = method.toLowerCase();

    // Find the path in spec (handle path parameters)
    const pathItem = this.spec.paths[path] as OpenAPIV3.PathItemObject | undefined;
    if (!pathItem) {
      return {
        valid: false,
        errors: [{ type: "missing", message: `Path ${path} not found in OpenAPI spec` }],
        endpoint: path,
        method,
        statusCode: 0,
      };
    }

    const operation = pathItem[normalizedMethod as keyof OpenAPIV3.PathItemObject] as
      | OpenAPIV3.OperationObject
      | undefined;
    if (!operation) {
      return {
        valid: false,
        errors: [{ type: "missing", message: `Method ${method} not found for path ${path}` }],
        endpoint: path,
        method,
        statusCode: 0,
      };
    }

    // Make the actual API call
    let response: any;
    let statusCode: number;
    try {
      const url = `${this.baseUrl}${path}`;
      const config = {
        method: normalizedMethod,
        url,
        headers: headers || {},
        data: requestData,
        validateStatus: () => true, // Accept any status code
      };

      response = await axios(config);
      statusCode = response.status;
    } catch (error) {
      return {
        valid: false,
        errors: [
          {
            type: "missing",
            message: `Failed to call API: ${error instanceof Error ? error.message : String(error)}`,
          },
        ],
        endpoint: path,
        method,
        statusCode: 0,
      };
    }

    // Validate status code
    const responses = operation.responses;
    const responseSpec = responses[statusCode.toString()] as OpenAPIV3.ResponseObject | undefined;
    if (!responseSpec) {
      errors.push({
        type: "status",
        message: `Status code ${statusCode} not documented in OpenAPI spec`,
        expected: Object.keys(responses),
        received: statusCode,
      });
    }

    // Validate response schema if available
    if (responseSpec && "content" in responseSpec && responseSpec.content) {
      const contentType = Object.keys(responseSpec.content)[0];
      const mediaType = responseSpec.content[contentType] as OpenAPIV3.MediaTypeObject;

      if (mediaType.schema) {
        const schema = this.resolveSchema(mediaType.schema);
        const validate = ajv.compile(schema);
        const valid = validate(response.data);

        if (!valid && validate.errors) {
          validate.errors.forEach((err) => {
            errors.push({
              type: "schema",
              message: err.message || "Schema validation failed",
              path: err.instancePath,
              expected: err.params,
              received: response.data,
            });
          });
        }
      }
    }

    return {
      valid: errors.length === 0,
      errors,
      endpoint: path,
      method,
      statusCode,
    };
  }

  private resolveSchema(schema: OpenAPIV3.ReferenceObject | OpenAPIV3.SchemaObject): any {
    if ("$ref" in schema) {
      // Simple ref resolution - could be expanded for complex cases
      const refPath = schema.$ref.replace("#/", "").split("/");
      let resolved: any = this.spec;
      for (const part of refPath) {
        resolved = resolved[part];
      }
      return resolved;
    }
    return schema;
  }

  async validateAll(
    testCases: Array<{ path: string; method: string; data?: any; headers?: Record<string, string> }>
  ): Promise<ValidationResult[]> {
    const results: ValidationResult[] = [];
    for (const testCase of testCases) {
      const result = await this.validateEndpoint(testCase.path, testCase.method, testCase.data, testCase.headers);
      results.push(result);
    }
    return results;
  }

  getEndpoints(): Array<{ path: string; methods: string[] }> {
    if (!this.spec) {
      throw new Error("OpenAPI spec not loaded");
    }

    return Object.entries(this.spec.paths).map(([path, pathItem]) => ({
      path,
      methods: Object.keys(pathItem as OpenAPIV3.PathItemObject).filter((key) =>
        ["get", "post", "put", "patch", "delete"].includes(key)
      ),
    }));
  }
}
