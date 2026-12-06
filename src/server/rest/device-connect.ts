import "server-only";
import { prisma } from "@/server/db";
import { createConnectRequest, findConnectedDevice, receiveConnectRequest } from "@/server/tokens/api";
import { findUserTokenByHash, recordTokenUsage } from "@/server/tokens/api.server";
import { limitAccountRequest } from "@/server/usage/api.server";
import { makeConnectReceiveRequest, makeConnectStartRequest, makeDeviceRequest } from "./device-connect-handler";

export const connectStartRequest = makeConnectStartRequest({
  createConnectRequest: (input, at) => createConnectRequest(prisma, input, at),
});

export const connectReceiveRequest = makeConnectReceiveRequest({
  receiveConnectRequest: (input, at) => receiveConnectRequest(prisma, input, at),
});

export const deviceRequest = makeDeviceRequest({
  findUserTokenByHash,
  recordTokenUsage,
  requestLimit: limitAccountRequest,
  findConnectedDevice: (tokenId) => findConnectedDevice(prisma, tokenId),
});
