#!/usr/bin/env bash
# Tests deploy.sh against a throwaway cluster. Each scenario runs in its own namespace, with
# only the "edit" role there, which matches the EKS edit policy the real deploy role gets.
#
# LOAD_IMAGES: command that puts the named local images into the cluster.
#   kind: LOAD_IMAGES="kind load docker-image" test/run.sh
set -euo pipefail
cd "$(dirname "$0")"
: "${LOAD_IMAGES:?LOAD_IMAGES is required}"
T="$(mktemp -d)"; mkdir "$T/bin"
trap 'rm -rf "$T"' EXIT
export IMAGE=web-service-test TIMEOUT=90s

images=()
for v in v1:ok v2:ok v3:ok crash:crash unhealthy:unhealthy; do
  docker build -q --build-arg "VERSION=${v%:*}" --build-arg "MODE=${v#*:}" -t "$IMAGE:${v%:*}" app > /dev/null
  images+=("$IMAGE:${v%:*}")
done
$LOAD_IMAGES "${images[@]}" > /dev/null

# Stands in for Secrets Manager: the secret id is a file.
cat > "$T/bin/aws" <<'AWS'
#!/usr/bin/env bash
[[ "$1 $2 $3" == "secretsmanager get-secret-value --secret-id" ]] && cat "$4"
AWS
chmod +x "$T/bin/aws"; export PATH="$T/bin:$PATH"
printf 'port: 10000\nhealthPath: /health\nstartupSeconds: 10\nenv: {PLAIN: "yes"}\n' > "$T/values.yaml"
export VALUES_FILE="$T/values.yaml"

setup() { # <namespace>; switches to a login that can only edit that namespace
  local admin="${KUBECONFIG:-$HOME/.kube/config}" token
  export NAMESPACE="$1" SERVICE=app KUBECONFIG="$T/$1.kubeconfig"
  cp "$admin" "$KUBECONFIG"
  kubectl create namespace "$1" > /dev/null
  kubectl label namespace "$1" pod-security.kubernetes.io/enforce=restricted > /dev/null
  kubectl -n "$1" create serviceaccount deployer > /dev/null
  kubectl -n "$1" create rolebinding deployer --clusterrole=edit --serviceaccount="$1:deployer" > /dev/null
  token="$(kubectl -n "$1" create token deployer)"
  kubectl config set-credentials deployer --token="$token" > /dev/null
  kubectl config set-context --current --user=deployer > /dev/null
  ! kubectl get namespace kube-system > /dev/null 2>&1 || { echo "deployer has too much access"; return 1; }
}
die() { echo "FAILED: $*"; exit 1; }
passes() { ../deploy.sh "$@" || die "$* should have worked"; }
fails() { # <expected text> <args>; the output is kept in $T/$NAMESPACE.out
  local want="$1"; shift
  if ../deploy.sh "$@" > "$T/$NAMESPACE.out" 2>&1; then cat "$T/$NAMESPACE.out"; die "$* should have failed"; fi
  grep -qF -- "$want" "$T/$NAMESPACE.out" || { cat "$T/$NAMESPACE.out"; die "expected: $want"; }
}
serves() { # <expected answer>, asked from inside the cluster
  local got="" try
  # The old pod may answer for a moment while it shuts down, so wait for five equal answers.
  for try in 1 2 3 4 5 6 7 8 9 10; do
    got="$(kubectl -n "$NAMESPACE" exec deploy/app -- sh -c 'for i in 1 2 3 4 5; do wget -qO- http://app/; done' | sort -u)" || true
    if [[ "$got" == "$1" ]]; then echo "ok: serving $1"; return 0; fi
    sleep 1
  done
  die "expected \"$1\", got \"$got\" after $try tries"
}

releases() { # push, zero downtime, failed release, manual rollback
  setup t-releases
  passes release v1; serves "v1 -"
  kubectl -n "$NAMESPACE" run client --image="$IMAGE:v1" --restart=Never --overrides='{"spec":{"securityContext":{"runAsNonRoot":true,"runAsUser":1000,"seccompProfile":{"type":"RuntimeDefault"}},"containers":[{"name":"client","image":"'"$IMAGE:v1"'","imagePullPolicy":"IfNotPresent","securityContext":{"allowPrivilegeEscalation":false,"capabilities":{"drop":["ALL"]}},"command":["sh","-c","while true; do wget -T 3 -qO- http://app/ || echo LOST; done"]}]}}' > /dev/null
  kubectl -n "$NAMESPACE" wait --for=condition=Ready pod/client --timeout=60s > /dev/null
  passes release v2; serves "v2 -"
  fails "still on v2" release crash
  grep -q "deliberate crash" "$T/$NAMESPACE.out" || die "the app's own error is not shown"
  serves "v2 -"
  fails "still on v2" release unhealthy; serves "v2 -"
  passes release v3; serves "v3 -"
  passes rollback previous; serves "v2 -"
  passes rollback v1; serves "v1 -"
  passes rollback v1
  fails "No earlier good release" rollback crash; serves "v1 -"
  sleep 6
  kubectl -n "$NAMESPACE" logs client > "$T/client"
  ! grep -q LOST "$T/client" || die "$(grep -c LOST "$T/client") requests were lost during releases"
  ! grep -qE 'crash|unhealthy' "$T/client" || die "a failed release answered requests"
  echo "ok: $(wc -l < "$T/client") requests during releases, none lost"
}

first_release() { # nothing to go back to
  setup t-first
  fails "has no live release" rollback previous
  fails "no earlier good release" release crash
  passes release v1; serves "v1 -"
}

half_done() { [[ "$(helm -n "$NAMESPACE" history app -o json)" == *pending* ]]; }
interrupted() { # a run that was killed half way must not block the next one
  local pid
  setup t-interrupted
  passes release v1
  ../deploy.sh release unhealthy > /dev/null 2>&1 & pid=$!
  until half_done; do sleep 0.5; done
  pkill -KILL -P "$pid" helm; kill -KILL "$pid"
  half_done || die "the release was not left half done"
  passes release v2; serves "v2 -"
}

settings() { # secrets and the command that runs before a release
  setup t-settings
  export SECRET_ID="$T/secret.json"
  echo '{"TOKEN": "first value: \"quoted\" $x #1", "NUMBER": 5}' > "$SECRET_ID"
  passes release v1; serves 'v1 first value: "quoted" $x #1'
  echo '{"TOKEN": "second"}' > "$SECRET_ID"
  passes release v1; serves "v1 second"
  echo '{"TOKEN": {"nested": 1}}' > "$SECRET_ID"
  fails "must be flat JSON" release v2
  SECRET_ID="$T/missing.json" fails "Cannot read secret" release v2
  serves "v1 second"
}

pre_deploy() {
  setup t-predeploy
  export SECRET_ID="$T/pre.json" VALUES_FILE="$T/pre.yaml"
  echo '{"TOKEN": "abc"}' > "$SECRET_ID"
  # Succeeds only for v1, and only if the secrets are there.
  { cat "$T/values.yaml"; echo 'preDeployCommand: ["sh", "-c", "echo migrating $VERSION; test \"$VERSION$TOKEN\" = v1abc"]'; } > "$VALUES_FILE"
  passes release v1; serves "v1 abc"
  fails "still on v1" release v2
  grep -q "migrating v2" "$T/$NAMESPACE.out" || die "the command's output is not shown"
  serves "v1 abc"
}

scenarios=("$@")
if (($# == 0)); then scenarios=(releases first_release interrupted settings pre_deploy); fi
for s in "${scenarios[@]}"; do ( "$s" ) > "$T/$s.log" 2>&1 & pids+=($!); done
bad=0
for i in "${!scenarios[@]}"; do
  if wait "${pids[$i]}"; then echo "PASS ${scenarios[$i]}"; grep '^ok: .*lost' "$T/${scenarios[$i]}.log" || true
  else echo "FAIL ${scenarios[$i]}"; cat "$T/${scenarios[$i]}.log"; bad=1; fi
done
exit "$bad"
