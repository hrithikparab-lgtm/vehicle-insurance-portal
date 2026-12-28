# Website deployment on AWS

A push to `main` that changes `frontend/` builds the website, uploads it to S3 and refreshes
CloudFront. The workflow then checks the live site. If a check fails, it restores the last good
release and the run is marked failed. The API and database are not part of this and stay on Render.

## AWS setup (once per site)

**S3 bucket** in `ap-south-1`: private, Block Public Access on. Do not expire objects under
`releases/`, because rollback needs them.

**CloudFront distribution**
- Origin: the S3 bucket (not the S3 website endpoint) with origin access control, and
  **origin path `/live`**. The bucket policy lets only this distribution read `live/*`.
- Default root object: `index.html`. Redirect HTTP to HTTPS.
- Cache policy: `CachingOptimized`.
- This viewer-request function, so that links such as `/policy` open the app:

```js
function handler(event) {
  var request = event.request;
  if (!request.uri.split('/').pop().includes('.')) request.uri = '/index.html';
  return request;
}
```

**GitHub sign-in role (OIDC)**, with provider `token.actions.githubusercontent.com`.

Trust policy condition:

```json
"StringEquals": {
  "token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
  "token.actions.githubusercontent.com:sub": "repo:hrithikparab-lgtm/vehicle-insurance-portal:ref:refs/heads/main"
}
```

If the repository is renamed or moved to another GitHub owner, update `sub` in the same change, or
deployments stop. GitHub also adds numeric ids to it after a move:
`repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main`
([GitHub reference](https://docs.github.com/en/actions/reference/security/oidc)).

Permissions:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET" },
    { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject"], "Resource": "arn:aws:s3:::BUCKET/*" },
    { "Effect": "Allow", "Action": "s3:DeleteObject", "Resource": "arn:aws:s3:::BUCKET/live/*" },
    { "Effect": "Allow", "Action": ["cloudfront:CreateInvalidation", "cloudfront:GetInvalidation"],
      "Resource": "arn:aws:cloudfront::ACCOUNT_ID:distribution/DISTRIBUTION_ID" }
  ]
}
```

## GitHub setup

Add these under **Settings > Secrets and variables > Actions > Variables**. None is a secret.
Until `AWS_DEPLOY_ROLE_ARN` exists, the deploy job is skipped.

| Variable | Value |
|---|---|
| `S3_BUCKET` | Bucket name |
| `CLOUDFRONT_DISTRIBUTION_ID` | Distribution id |
| `SITE_URL` | The address to check, such as `https://d111111abcdef8.cloudfront.net` |
| `AWS_DEPLOY_ROLE_ARN` | Role ARN. Add this one last |
| `AWS_REGION` | Optional, default `ap-south-1` |
| `VITE_API_BASE` | Optional, default `https://vehicle-insurance-api-jigi.onrender.com` |

The deployment and its checks do not need the API. Without it the pages open but show no premium. To
use the API from the new address, add that address to the API's `FRONTEND_ORIGIN` list.

If the site is reachable only by VPN or from the office, leave `SITE_URL` empty. GitHub's runners
cannot reach it, so only failed uploads are rolled back automatically.

## Rolling back by hand

**Actions > Website > Run workflow**, on `main`. Enter `previous`, or the commit SHA of an earlier
release. The next push to `main` deploys `main` again, so revert the bad commit too.

## What the automatic check covers

It confirms that the home page, a deep link, and every script and stylesheet are served from the new
release. It does not open a browser or call the API, so an error inside the app still needs a person
or a test to notice it.

## Using this for another static site

Copy `.github/actions/deploy-static-site` and `.github/workflows/deploy-web.yml`. Then change the
folder, build command and variables in the workflow. For a site with ordinary pages instead of one
app, set `check-path: ""`, and make the CloudFront function match that site's own redirects. If file
names do not change with their content, set `hashed-prefix: ""`. A site with no build step can skip
the npm steps.
