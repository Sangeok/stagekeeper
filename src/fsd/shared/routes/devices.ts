const DEVICES_PATH = "/settings/devices";
const CONNECT_PATH = "/connect";
export const DEVICES_INSTALL_SECTION = "install-the-plugin";

export function devicesPath(): string {
  return DEVICES_PATH;
}

export function connectPath(): string {
  return CONNECT_PATH;
}

export function devicesInstallPath(): string {
  return `${DEVICES_PATH}#${DEVICES_INSTALL_SECTION}`;
}
