/** Bounded, plain-text questions. Answering never grants execution authority. */
export interface UserInputOption {
  readonly id: string;
  readonly label: string;
  readonly description?: string;
}

export interface UserInputQuestion {
  readonly id: string;
  readonly question: string;
  readonly options: readonly UserInputOption[];
}

export interface UserInputAnswer {
  readonly questionId: string;
  readonly optionId?: string;
  readonly text?: string;
}

export interface UserInputResponse {
  readonly status: "answered" | "skipped";
  readonly answers: readonly UserInputAnswer[];
}

/** Exact immutable Tool identity is the answer's compare-and-set boundary. */
export interface ResolveToolUserInputRequest {
  readonly sessionId: string;
  readonly turnId: string;
  readonly inputId: string;
  readonly jobId: string;
  readonly executionId: string;
  readonly sourceMessageId: string;
  readonly toolCallId: string;
  readonly expectedCreatedAt: number;
  readonly response: UserInputResponse;
}

export interface ConversationUserInput {
  readonly requestId: string;
  readonly questions: readonly UserInputQuestion[];
  readonly state: "pending" | "answered" | "skipped" | "cancelled";
  readonly response?: UserInputResponse;
}
