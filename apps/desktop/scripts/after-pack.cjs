const verifyMacHelpers = require("./verify-mac-helpers.cjs");
const { resourcesDirForPack, verifyPackagedResources } = require("./verify-packaged-bundle.cjs");

module.exports = async (context) => {
  await verifyMacHelpers(context);
  await verifyPackagedResources(resourcesDirForPack(context));
};
