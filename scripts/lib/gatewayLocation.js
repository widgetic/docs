'use strict';

/**
 * Where the API gateway (which builds the OpenAPI description and the SDKs) sits next to this repository.
 *
 * A checkout of the whole monorepo has it two folders up from `Frontend/`; a docs-only checkout (CI of the docs repository) has not,
 * and sets `GATEWAY_ROOT` or goes without: the scripts that read the gateway then read the copies kept in this repository instead.
 */

const path = require('path');

const GATEWAY_ROOT = process.env.GATEWAY_ROOT
  ? path.resolve(process.env.GATEWAY_ROOT)
  : path.resolve(__dirname, '../../../../Services/api-gateway-service');

/** The folder of the gateway that holds the generated SDKs and the OpenAPI descriptions. */
const GATEWAY_SDK_DIRECTORY = path.join(GATEWAY_ROOT, 'client-sdk');

module.exports = { GATEWAY_ROOT, GATEWAY_SDK_DIRECTORY };
