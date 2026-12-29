# Web service deployment on AWS

A reusable pipeline for backends and APIs. It does on AWS (EKS) what Render does: a push to `main`
builds the latest code and puts it live. For static sites, use [DEPLOY-AWS.md](DEPLOY-AWS.md).

## How it compares with Render

| On Render | Here |
|---|---|
| A push to the linked branch deploys | A push to `main` deploys |
| Newest push wins when several arrive | Same: one release at a time, and the newest waiting push goes next |
| Build command and start command | A `Dockerfile` |
| Old version serves until the new one is healthy | Same |
| Failed deploy leaves the old version running | Same, and the run shows the app's own logs |
| Rollback button | **Actions > Run workflow**, with `previous` or a commit SHA |
| Environment variables | Secrets in Secrets Manager, other settings in `deploy/<service>.yaml` |
| Saving a variable redeploys | Run the workflow once after changing a secret |
| Pre-deploy command | `preDeployCommand` |
| `PORT` is 10000 | Same |
| `[skip render]` in a commit message | `[skip ci]` |
| Restart after failed health checks | Same |
| Persistent disk | Not included. Files written by the app are lost at each release, so use S3 |

What happens on a push:

1. GitHub signs in to AWS with a short-lived token. No AWS key is stored.
2. It builds an image, tags it with the commit SHA and pushes it to ECR.
3. It reads the service's secrets and runs the pre-deploy command, if there is one.
4. It starts the new version beside the old one and waits for its health check.
5. Healthy: traffic moves over and the old version stops. Unhealthy: the new version is removed, the
   old one keeps serving, and the run turns red.

## What the cluster's owner must provide

1. Cluster name and region, with Kubernetes 1.30 or later.
2. A way for GitHub to reach the cluster's API. With a public endpoint, GitHub's own runners work. With
   a private one, the job must run inside the VPC, for example on a CodeBuild-hosted GitHub runner.
   Then only the `runs-on` line changes.
3. Authentication mode `API` or `API_AND_CONFIG_MAP`.
4. One namespace per application. The pipeline cannot create namespaces.
5. Access for each deploy role, limited to its own namespace:

   ```bash
   aws eks create-access-entry --cluster-name CLUSTER --type STANDARD \
     --principal-arn arn:aws:iam::ACCOUNT_ID:role/github-deploy-SERVICE
   aws eks associate-access-policy --cluster-name CLUSTER \
     --principal-arn arn:aws:iam::ACCOUNT_ID:role/github-deploy-SERVICE \
     --policy-arn arn:aws:eks::aws:cluster-access-policy/AmazonEKSEditPolicy \
     --access-scope type=namespace,namespaces=NAMESPACE
   ```

6. Whether the nodes are Intel/AMD or Graviton (ARM). Images must match. The default is Intel/AMD.
7. Permission for the nodes to pull images from ECR.
8. How traffic comes in: which ingress class, host names and certificate to use.

## Setup for each service

Replace the capital words. `PREFIX/SERVICE` is used for both the ECR repository and the secret.

### 1. Create the image repository

**ECR > Create repository**. Name `PREFIX/SERVICE`, image tags **Immutable**. Add the tags your account
requires, such as `ProjectName` and `ProjectOwner`. Then add a lifecycle rule that keeps the newest 30
images, so old ones do not cost money. The pipeline can go back 20 releases.

### 2. Store the environment variables

**Secrets Manager > Store a new secret > Other type of secret**. Add each secret variable from Render
as a key and value, and name it `PREFIX/SERVICE`. Skip this if the app has no secrets.

### 3. Create the role for GitHub

Follow step 6 in [DEPLOY-AWS.md](DEPLOY-AWS.md#6-create-the-role-for-github), with this app's
repository and the name `github-deploy-SERVICE`. Use this inline policy instead:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "ecr:GetAuthorizationToken", "Resource": "*" },
    { "Effect": "Allow",
      "Action": ["ecr:BatchCheckLayerAvailability", "ecr:BatchGetImage", "ecr:GetDownloadUrlForLayer",
        "ecr:InitiateLayerUpload", "ecr:UploadLayerPart", "ecr:CompleteLayerUpload", "ecr:PutImage"],
      "Resource": "arn:aws:ecr:REGION:ACCOUNT_ID:repository/PREFIX/SERVICE" },
    { "Effect": "Allow", "Action": "secretsmanager:GetSecretValue",
      "Resource": "arn:aws:secretsmanager:REGION:ACCOUNT_ID:secret:PREFIX/SERVICE-??????" },
    { "Effect": "Allow", "Action": "eks:DescribeCluster",
      "Resource": "arn:aws:eks:REGION:ACCOUNT_ID:cluster/CLUSTER" }
  ]
}
```

Then give the role's ARN to the cluster's owner for item 5 above.

### 4. Add the files to the app's repository

From `.github/actions/deploy-web-service`:

| Copy | To |
|---|---|
| The whole folder | The same path |
| `starter/web-service.yml` | `.github/workflows/SERVICE.yml` |
| `starter/service.yaml` | `deploy/SERVICE.yaml` |
| `starter/Dockerfile.node` or `Dockerfile.python` | `Dockerfile`, unless the app has one |
| `starter/dockerignore` | `.dockerignore`, unless the app has one |

Edit the lines marked `CHANGE`. For two services in one repository, add one workflow, one settings
file, one role and one secret for each, and put both in the same namespace.

Check two things in the app: it listens on `0.0.0.0` at the port in `PORT`, and it has a page such as
`/health` that answers 200. Without one, set `healthPath: ""`, and only the open port is checked.

### 5. Add the GitHub variables

**Settings > Secrets and variables > Actions > Variables**:

| Variable | Value |
|---|---|
| `EKS_CLUSTER` | Cluster name |
| `AWS_DEPLOY_ROLE_ARN` | Role ARN. Add this one last, because deployments start once it exists |

With two services in one repository, use a separate role variable for each and change its name in the
workflow, both in the `if:` line and in `role-arn`.

### 6. Prove it

1. Merge a visible change and check that it appears.
2. Run the workflow with `previous` and check that the old version returns.
3. Merge a change that breaks the start command. The run should turn red and the service should keep
   working. Then revert it.

Keep the Render service until all of this has passed and its traffic has moved.

## Good to know

- **Rollback** brings back the old code with the settings and secrets it had then. It does not undo
  database changes, so migrations must also work with the previous version. The next push to `main`
  deploys `main` again, so revert the bad commit too.
- **Health checks** only prove that the app answers. They do not test its features.
- **Secrets** pass through the GitHub run, hidden in its log, and are stored in the namespace. Anyone
  who can edit the namespace can read them.
- **Protect `main`** with a required review, because every merge goes live.

## Tests

`.github/actions/deploy-web-service/test/run.sh` runs the release script on a throwaway cluster, with
the same limited access as the real role: normal releases without lost requests, a crash, a failed
health check, manual rollback, an interrupted run, secrets, and the pre-deploy command. The AWS parts
(sign-in, ECR, Secrets Manager and EKS access) can only be proven with the first real service.
