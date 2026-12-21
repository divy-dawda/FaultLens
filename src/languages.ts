export const pythonInstall = [
  'python -m pip install opentelemetry-distro opentelemetry-exporter-otlp-proto-http',
  'opentelemetry-bootstrap -a install',
].join('\n')
export const pythonInit =
  'from opentelemetry.instrumentation.auto_instrumentation import initialize\ninitialize()'
export const javaAgent =
  'https://github.com/open-telemetry/opentelemetry-java-instrumentation/releases/latest/download/opentelemetry-javaagent.jar'
export const javaStart = 'java -javaagent:./opentelemetry-javaagent.jar -jar app.jar'
export const goInstall = 'go get go.opentelemetry.io/otel/exporters/otlp/otlptrace/otlptracehttp'

export function traceConfig(service: string, endpoint: string, key: string, shell = 'Environment') {
  const variables = {
    OTEL_SERVICE_NAME: service,
    OTEL_EXPORTER_OTLP_TRACES_ENDPOINT: endpoint,
    OTEL_EXPORTER_OTLP_TRACES_PROTOCOL: 'http/protobuf',
    OTEL_TRACES_EXPORTER: 'otlp',
    OTEL_METRICS_EXPORTER: 'none',
    OTEL_LOGS_EXPORTER: 'none',
  }
  const lines = Object.entries(variables).map(([name, value]) => {
    if (shell === 'PowerShell') return '$env:' + name + " = '" + value + "'"
    if (shell === 'Bash') return 'export ' + name + "='" + value + "'"
    return name + '=' + value
  })
  // Prompt for the secret at runtime so shell history never captures a project key.
  if (shell === 'PowerShell')
    lines.push(
      "$env:OTEL_EXPORTER_OTLP_TRACES_HEADERS = 'x-faultlens-key=' + [System.Net.NetworkCredential]::new('', (Read-Host 'FaultLens ingestion key' -AsSecureString)).Password",
    )
  else if (shell === 'Bash')
    lines.push(
      `read -rsp 'FaultLens ingestion key: ' faultlens_key && echo && export OTEL_EXPORTER_OTLP_TRACES_HEADERS="x-faultlens-key=$faultlens_key" && unset faultlens_key`,
    )
  else lines.push('OTEL_EXPORTER_OTLP_TRACES_HEADERS=x-faultlens-key=' + key)
  return lines.join('\n')
}
