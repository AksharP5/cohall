import {
  RelayClient,
  RelayDecodeError,
  RelayRequestError,
  type RelayClientError,
  transport,
} from "@cohall/client"
import { SocketEvent, compareVersions, fitsAuthorizationHeader } from "@cohall/protocol"
import { Effect, Option, Schema } from "effect"

// Doctor reports are often shared. Keep response bodies and proxy messages out of them.
const credentialFailure = (reason: string, error: RelayClientError, token: string) => {
  if (error instanceof RelayDecodeError)
    return fitsAuthorizationHeader(token.trimEnd())
      ? `${reason}. Invalid relay response. Check the relay address and version.`
      : `${reason}. Check the credential for whitespace or invalid header characters.`
  const { status } = error
  if (status === undefined) return `${reason}. Check the connection to the relay and try again.`
  if (status >= 300 && status < 400)
    return `${reason} (HTTP ${status}). Use the final relay address in your Cohall configuration.`
  return `${reason} (HTTP ${status}). Check the relay and try again.`
}

const checkDeviceCredential = (relayUrl: string, deviceToken: string) =>
  Effect.runPromise(
    RelayClient.make({ baseUrl: relayUrl, token: deviceToken })
      .verifyDeviceCredential()
      .pipe(
        Effect.match({
          onSuccess: ({ device, deviceId }) => ({ device, boundDeviceId: deviceId }),
          onFailure: (error) => {
            const status = error instanceof RelayRequestError ? error.status : undefined
            if (status === 401 || status === 403)
              return "Device credential was rejected by the relay; pair this device again with a new pairing token"
            return credentialFailure("Could not verify the device credential", error, deviceToken)
          },
        }),
      ),
  )

const checkClientCredential = (relayUrl: string, clientToken: string, includeDevices: boolean) => {
  const client = RelayClient.make({ baseUrl: relayUrl, token: clientToken })
  const check = includeDevices
    ? client.deviceVersions()
    : client.verifyClientCredential().pipe(Effect.as([]))
  return Effect.runPromise(
    check.pipe(
      Effect.match({
        onSuccess: (devices) => ({ status: "ok" as const, devices }),
        onFailure: (error) => {
          const httpStatus = error instanceof RelayRequestError ? error.status : undefined
          return {
            status: "error" as const,
            ...(httpStatus === undefined ? {} : { http_status: httpStatus }),
            error:
              httpStatus === 401 || httpStatus === 403
                ? `Client credential was rejected by the relay (HTTP ${httpStatus}). Check the relay address. If the credential expired or was revoked, run cohall pair on the relay host and cohall join here, then restart the MCP connection.`
                : credentialFailure("Client relay check failed", error, clientToken),
          }
        },
      }),
    ),
  )
}

const isServerVersion = Schema.is(SocketEvent.cases.Connected.fields.serverVersion)

const relayRelease = (version: string | undefined) => {
  if (!isServerVersion(version)) return undefined
  try {
    // Older relays reject device tokens on HTTP routes they do not have.
    return {
      version,
      supportsDeviceCheck: compareVersions(version, "0.10.2") >= 0,
      reportsDeviceStatus: compareVersions(version, "0.15.0") >= 0,
    }
  } catch {
    return undefined
  }
}

/** Checks that a Cohall relay answers at this address, without sending it a credential. */
export const checkRelayAddress = async (relayUrl: string) => {
  let relayProblem: string | undefined
  const response = await transport
    .send(`${relayUrl}/api/health`, { signal: AbortSignal.timeout(10_000) })
    .catch((cause: unknown) => {
      relayProblem = RelayClient.connectionProblem(relayUrl, cause)
      return undefined
    })
  const relayRedirected =
    response !== undefined &&
    response.status >= 300 &&
    response.status < 400 &&
    response.headers.get("location") !== null
  // Read even an error body, since an unread one keeps the command from exiting.
  const body =
    response &&
    (await RelayClient.readJsonResponse(response, "doctor.health").catch(() => undefined))
  const health = Option.getOrUndefined(
    Schema.decodeUnknownOption(
      Schema.Struct({ ok: Schema.Literal(true), version: Schema.optionalKey(Schema.String) }),
    )(response?.ok ? body : undefined),
  )

  const release = relayRelease(health?.version)
  const relayWarning = relayRedirected
    ? "Relay redirected the health check. Use the final relay address."
    : response?.ok !== true
      ? (relayProblem ??
        `${relayUrl} answered the health check with HTTP ${response?.status}. Check the relay address and any proxy.`)
      : health === undefined
        ? "Invalid Cohall health response. Check the relay address and any login page or proxy."
        : undefined
  return { health, release, relayWarning }
}

export const checkRelay = async (
  relayUrl: string,
  clientToken: string | undefined,
  deviceToken: string | undefined,
) => {
  const { health, release, relayWarning } = await checkRelayAddress(relayUrl)

  const canCheckDevice = deviceToken !== undefined && release?.supportsDeviceCheck === true
  const needDeviceList = deviceToken !== undefined && !release?.reportsDeviceStatus
  const [authentication, deviceCheck] = await Promise.all([
    clientToken === undefined
      ? { status: "not configured" as const }
      : health === undefined
        ? { status: "not checked" as const }
        : checkClientCredential(relayUrl, clientToken, needDeviceList),
    canCheckDevice ? checkDeviceCredential(relayUrl, deviceToken) : undefined,
  ])
  // Fall back when the worker check fails or the credential isn't bound to a device.
  const clientAuthentication =
    !needDeviceList &&
    deviceCheck !== undefined &&
    (typeof deviceCheck === "string" || deviceCheck.device === undefined) &&
    clientToken !== undefined &&
    authentication.status === "ok"
      ? await checkClientCredential(relayUrl, clientToken, true)
      : authentication
  return {
    relayWarning,
    relayVersion: release?.version,
    clientAuthentication,
    deviceCredentialWarning: typeof deviceCheck === "string" ? deviceCheck : undefined,
    ...(typeof deviceCheck === "string" ? {} : deviceCheck),
  }
}

export const deviceVersionWarning = (
  cliVersion: string,
  deviceVersion: string | undefined,
): string | undefined =>
  deviceVersion === undefined || deviceVersion === cliVersion
    ? undefined
    : `Running device daemon uses Cohall ${deviceVersion}, while this CLI is ${cliVersion}. Run upgrade through the executable configured by the device service.`
