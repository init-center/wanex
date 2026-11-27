import type {
  DelegationDependencyKind,
  DelegationGraphState,
  DelegationNodeKind,
  DelegationNodeState,
} from "@wanex/protocol";
import { expectOneOf } from "./codec-common.js";

export const expectDelegationGraphState = (value: unknown): DelegationGraphState =>
  expectOneOf(value, "delegation_graph.state", "delegation graph state", [
    "open", "running", "succeeded", "failed", "cancelled",
  ]);

export const expectDelegationNodeKind = (value: unknown): DelegationNodeKind =>
  expectOneOf(value, "delegation_graph_node.kind", "delegation node kind", [
    "agent_task", "workspace_task", "tool_task", "aggregation",
  ]);

export const expectDelegationNodeState = (value: unknown): DelegationNodeState =>
  expectOneOf(value, "delegation_graph_node.state", "delegation node state", [
    "pending", "ready", "running", "succeeded", "failed", "cancelled", "skipped",
  ]);

export const expectDelegationDependencyKind = (value: unknown): DelegationDependencyKind =>
  expectOneOf(value, "delegation_graph_dependency.kind", "delegation dependency kind", [
    "after_success", "after_terminal",
  ]);
