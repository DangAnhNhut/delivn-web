export function isOrderSubmissionEnabled(): boolean {
  if (process.env.NODE_ENV === "test") {
    return process.env.DELIVN_TEST_DISABLE_ORDER_SUBMISSION !== "true";
  }
  return process.env.DELIVN_ENABLE_ORDER_SUBMISSION === "true";
}

