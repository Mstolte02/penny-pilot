/**
 * Runs before the jest-expo setup.
 *
 * jest-expo finds native-module mocks by reading the stack with stacktrace-js. That
 * parser reads the text of `error.stack`, and it breaks when the repo path has
 * parentheses, such as "Penny Pilot Budget App (Mobile)". Then jest-expo throws
 * "The path argument must be of type string. Received null" and no suite starts.
 *
 * This mock gives the same frames from V8 call sites, which hold the real file names.
 */
/* eslint-env jest, node */

function getSync() {
  const previous = Error.prepareStackTrace;
  let sites = [];
  try {
    Error.prepareStackTrace = (_error, callSites) => callSites;
    const holder = {};
    Error.captureStackTrace(holder, getSync);
    sites = holder.stack || [];
  } finally {
    Error.prepareStackTrace = previous;
  }

  return sites
    .map((site) => ({
      fileName: site.getFileName() || '',
      functionName: site.getFunctionName() || undefined,
      lineNumber: site.getLineNumber() || undefined,
      columnNumber: site.getColumnNumber() || undefined,
    }))
    .filter((frame) => frame.fileName);
}

jest.doMock('stacktrace-js', () => ({
  getSync,
  get: () => Promise.resolve(getSync()),
}));
