// Playwright needs --inspect in the unpacked Mac test app. Unsigned installers also
// disable signing discovery, but always have distribution targets (dir has none).
const inspectable = ({ electronPlatformName, targets }) =>
  electronPlatformName === "darwin" &&
  targets.length === 0 &&
  process.env.CSC_IDENTITY_AUTO_DISCOVERY === "false";

module.exports = async (context) => {
  if (!inspectable(context)) return;
  const { packager } = context;
  packager.config.electronFuses = {
    ...packager.config.electronFuses,
    enableNodeCliInspectArguments: true,
  };
};
module.exports.inspectable = inspectable;
