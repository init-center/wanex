import type {
  ConnectorCredentialState,
  ConnectorRegistrationState,
  ConnectorSessionState,
} from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectConnectorRegistrationState = (value: unknown): ConnectorRegistrationState =>
  expectOneOf(value, "connector_registration.state", "connector registration state", ["active", "disabled"]);

export const expectConnectorCredentialState = (value: unknown): ConnectorCredentialState =>
  expectOneOf(value, "connector_credential.state", "connector credential state", ["active", "revoked"]);

export const expectConnectorSessionState = (value: unknown): ConnectorSessionState =>
  expectOneOf(value, "connector_session.state", "connector session state", [
    "connecting", "connected", "disconnected", "expired", "failed",
  ]);
