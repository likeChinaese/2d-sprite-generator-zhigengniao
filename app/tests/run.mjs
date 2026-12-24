// Runs every test file in one process. This avoids the Node test runner's
// child-process isolation, which is blocked by the DSH file sandbox.
import "./api302.test.mjs";
import "./api302-errors.test.mjs";
import "./ark-errors.test.mjs";
import "./custom-errors.test.mjs";
import "./kling-errors.test.mjs";
import "./sprite-image.test.mjs";
import "./generate.test.mjs";
import "./server.local.test.mjs";
import "./persistence.test.mjs";
import "./motion-qa.test.mjs";
import "./pose-reference.test.mjs";
import "./reference-library.test.mjs";
import "./providers.test.mjs";
import "./frame-size.test.mjs";
import "./atlas-export.test.mjs";
