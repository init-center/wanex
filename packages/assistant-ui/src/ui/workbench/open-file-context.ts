import { createContext, useContext } from "react";

export interface WorkbenchFileTarget {
  readonly relativePath: string;
  readonly folderName?: string;
  readonly nonce: number;
}

export type OpenWorkbenchFile = (request: {
  readonly relativePath: string;
  readonly folderName?: string;
}) => void;

export const WorkbenchFileContext = createContext<OpenWorkbenchFile | undefined>(undefined);

export function useOpenWorkbenchFile(): OpenWorkbenchFile | undefined {
  return useContext(WorkbenchFileContext);
}
