{{- define "podSecurity" -}}
runAsNonRoot: true
runAsUser: {{ .Values.runAsUser }}
runAsGroup: {{ .Values.runAsUser }}
fsGroup: {{ .Values.runAsUser }}
seccompProfile:
  type: RuntimeDefault
{{- end }}

{{- define "containerSecurity" -}}
allowPrivilegeEscalation: false
capabilities:
  drop: ["ALL"]
{{- end }}

{{- define "env" -}}
- name: PORT
  value: {{ .Values.port | quote }}
{{- range $name, $value := .Values.env }}
- name: {{ $name }}
  value: {{ $value | toString | quote }}
{{- end }}
{{- end }}

{{- define "probe" -}}
{{- if .Values.healthPath }}
httpGet:
  path: {{ .Values.healthPath }}
  port: http
{{- else }}
tcpSocket:
  port: http
{{- end }}
timeoutSeconds: 5
{{- end }}
