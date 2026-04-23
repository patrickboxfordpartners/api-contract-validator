#!/usr/bin/env node
import { Command } from "commander";
import { APIContractValidator } from "./validator.js";
import chalk from "chalk";
import fs from "node:fs";
import path from "node:path";

const program = new Command();

program
  .name("api-contract-validator")
  .description("Validate API responses against OpenAPI/Swagger specifications")
  .version("1.0.0");

program
  .command("validate")
  .description("Validate an API endpoint against its OpenAPI spec")
  .requiredOption("-s, --spec <path>", "Path to OpenAPI/Swagger spec file")
  .requiredOption("-u, --url <url>", "Base URL of the API")
  .requiredOption("-p, --path <path>", "API endpoint path (e.g., /api/users)")
  .requiredOption("-m, --method <method>", "HTTP method (GET, POST, PUT, DELETE, etc.)")
  .option("-d, --data <json>", "Request body as JSON string")
  .option("-h, --headers <json>", "Request headers as JSON string")
  .action(async (options) => {
    try {
      const validator = new APIContractValidator(options.url);
      await validator.loadSpec(options.spec);

      const data = options.data ? JSON.parse(options.data) : undefined;
      const headers = options.headers ? JSON.parse(options.headers) : undefined;

      const result = await validator.validateEndpoint(options.path, options.method, data, headers);

      console.log(chalk.bold(`\n${options.method.toUpperCase()} ${options.path}`));
      console.log(chalk.gray(`Status: ${result.statusCode}`));

      if (result.valid) {
        console.log(chalk.green("\n✓ Validation passed"));
      } else {
        console.log(chalk.red("\n✗ Validation failed"));
        console.log(chalk.bold("\nErrors:"));
        result.errors.forEach((error, index) => {
          console.log(chalk.red(`\n${index + 1}. [${error.type}] ${error.message}`));
          if (error.path) {
            console.log(chalk.gray(`   Path: ${error.path}`));
          }
          if (error.expected) {
            console.log(chalk.gray(`   Expected: ${JSON.stringify(error.expected)}`));
          }
        });
        process.exit(1);
      }
    } catch (error) {
      console.error(chalk.red("Error:"), error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

program
  .command("validate-all")
  .description("Validate multiple endpoints from a test configuration file")
  .requiredOption("-s, --spec <path>", "Path to OpenAPI/Swagger spec file")
  .requiredOption("-u, --url <url>", "Base URL of the API")
  .requiredOption("-c, --config <path>", "Path to test configuration JSON file")
  .option("-o, --output <path>", "Output report to file")
  .action(async (options) => {
    try {
      const validator = new APIContractValidator(options.url);
      await validator.loadSpec(options.spec);

      const configContent = fs.readFileSync(options.config, "utf-8");
      const testCases = JSON.parse(configContent);

      console.log(chalk.bold(`\nValidating ${testCases.length} endpoints...\n`));

      const results = await validator.validateAll(testCases);

      let passCount = 0;
      let failCount = 0;

      results.forEach((result) => {
        const status = result.valid ? chalk.green("✓ PASS") : chalk.red("✗ FAIL");
        console.log(`${status} ${result.method.toUpperCase()} ${result.endpoint} (${result.statusCode})`);

        if (result.valid) {
          passCount++;
        } else {
          failCount++;
          result.errors.forEach((error) => {
            console.log(chalk.red(`  └─ [${error.type}] ${error.message}`));
          });
        }
      });

      console.log(chalk.bold(`\n${"─".repeat(50)}`));
      console.log(chalk.bold(`Total: ${results.length} | `) + chalk.green(`Pass: ${passCount} | `) + chalk.red(`Fail: ${failCount}`));

      if (options.output) {
        const report = {
          summary: {
            total: results.length,
            passed: passCount,
            failed: failCount,
            timestamp: new Date().toISOString(),
          },
          results,
        };
        fs.writeFileSync(options.output, JSON.stringify(report, null, 2));
        console.log(chalk.gray(`\nReport saved to ${options.output}`));
      }

      if (failCount > 0) {
        process.exit(1);
      }
    } catch (error) {
      console.error(chalk.red("Error:"), error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

program
  .command("list")
  .description("List all endpoints from OpenAPI spec")
  .requiredOption("-s, --spec <path>", "Path to OpenAPI/Swagger spec file")
  .action(async (options) => {
    try {
      const validator = new APIContractValidator("http://dummy.local");
      await validator.loadSpec(options.spec);

      const endpoints = validator.getEndpoints();

      console.log(chalk.bold(`\nEndpoints (${endpoints.length}):\n`));
      endpoints.forEach(({ path, methods }) => {
        console.log(chalk.cyan(path));
        methods.forEach((method) => {
          console.log(chalk.gray(`  ${method.toUpperCase()}`));
        });
      });
    } catch (error) {
      console.error(chalk.red("Error:"), error instanceof Error ? error.message : String(error));
      process.exit(1);
    }
  });

program.parse();
