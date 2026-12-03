import { createInterface } from "node:readline";

/** Hidden password prompt shared by the setup scripts. The password is never an argument and never printed. */
export function promptHidden(question: string): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!process.stdin.isTTY) {
      reject(
        new Error(
          "No terminal available for the password prompt. Set OWNER_PASSWORD for this run instead.",
        ),
      );
      return;
    }
    const rl = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    const write = (rl as unknown as { _writeToOutput: (s: string) => void })
      ._writeToOutput;
    process.stdout.write(question);
    (rl as unknown as { _writeToOutput: (s: string) => void })._writeToOutput =
      () => undefined; // do not echo the typed characters
    rl.question("", (answer) => {
      (
        rl as unknown as { _writeToOutput: (s: string) => void }
      )._writeToOutput = write;
      process.stdout.write("\n");
      rl.close();
      resolve(answer);
    });
  });
}

export async function readNewPassword(): Promise<string> {
  const fromEnv = process.env.OWNER_PASSWORD;
  if (fromEnv) return fromEnv;
  const first = await promptHidden("Password (min 10 characters): ");
  const second = await promptHidden("Repeat password: ");
  if (first !== second) throw new Error("The two passwords do not match.");
  return first;
}
