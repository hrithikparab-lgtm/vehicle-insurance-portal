# Website deployment on AWS

A push to `main` that changes `frontend/` builds the website, uploads it to S3 and refreshes
CloudFront. The workflow then checks the live site. If a check fails, it restores the last good
release and the run is marked failed. The API and database are not part of this and stay on Render.

## Before you start

You need these permissions in the AWS account. If you are not allowed to manage IAM, ask an
administrator to do steps 5 and 6.

| Steps | What it does | Permissions |
|---|---|---|
| 1 and 4 | Create the bucket and edit its policy | AWS managed policy `AmazonS3FullAccess`, or the narrower policy A below |
| 2 and 3 | Create the CloudFront function and distribution | AWS managed policy `CloudFrontFullAccess` |
| 5 and 6 | Let GitHub sign in to AWS | `iam:CreateOpenIDConnectProvider`, `iam:CreateRole`, `iam:TagRole`, `iam:PutRolePolicy`, plus IAM read access |
| 7 and 8 | Set variables and merge | Admin access to this GitHub repository. No AWS access |

`CloudFrontFullAccess` covers every distribution in the account, not only this one.

Policy A, limited to this site's bucket:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:ListAllMyBuckets", "Resource": "*" },
    { "Effect": "Allow", "Action": "s3:*", "Resource": ["arn:aws:s3:::BUCKET", "arn:aws:s3:::BUCKET/*"] }
  ]
}
```

Choose the bucket name first, because the policies need it. It must be unique across all of AWS, so
use something like `COMPANY-vehicle-insurance-web`. Replace the words in capitals (`BUCKET`,
`ACCOUNT_ID`, `DISTRIBUTION_ID`) wherever they appear below. The account id is the 12-digit number in
the menu at the top right of the AWS console.

**Tags.** This account requires two tags when a bucket or role is created: `ProjectName` and
`ProjectOwner`. Type the keys exactly like that, and give each a value. Without both tags, creation
fails with an access denied error, even if you have the right permissions.

The account may be shared, so change only what you create here.

AWS changes its console from time to time. If a label differs, look for the closest match.

## AWS setup (once per site)

### 1. Create the bucket

1. Open **S3**, and choose **Asia Pacific (Mumbai) ap-south-1** as the region at the top right.
2. Choose **Create bucket** and enter the bucket name.
3. Under **Tags**, choose **Add new tag** twice and add `ProjectName` and `ProjectOwner`.
4. Leave everything else as it is. **Block all public access** must stay on.
5. Choose **Create bucket**. Leave the bucket empty, and do not turn on static website hosting.

Do not add a lifecycle rule that deletes files under `releases/`. Rollback needs them.

### 2. Create the CloudFront function

This makes links such as `/policy` open the app instead of an error.

1. Open **CloudFront > Functions > Create function**.
2. Name it `vehicle-insurance-spa-rewrite`, keep the runtime `cloudfront-js-2.0`, and create it.
3. On the **Build** tab, replace the code with this, then choose **Save changes**:

```js
function handler(event) {
  var request = event.request;
  if (!request.uri.split('/').pop().includes('.')) request.uri = '/index.html';
  return request;
}
```

4. On the **Publish** tab, choose **Publish function**.

### 3. Create the distribution

1. Open **CloudFront > Distributions > Create distribution**.
2. If you are asked to choose a plan, choose **pay as you go**. A function cannot be shared with a
   distribution on a fixed-price plan, and an account can have only 3 free plans.
3. Enter the name `vehicle-insurance-web`, choose **Single website or app**, and choose **Next**. Skip
   the domain.
4. For the origin type, choose **Amazon S3**. Choose **Browse S3** and select the bucket.
5. If there is an **Origin path** field, enter `/live`.
6. Keep the option that lets CloudFront access the private bucket, and **Use recommended origin
   settings**. Choose **Next**.
7. On the security page, choose not to enable AWS WAF for this test, because it adds cost. Ask your
   security team before using a real domain. Then choose **Next** and **Create distribution**.

Now open the new distribution and check two things:

- **Origins** tab: select the origin, choose **Edit**, and make sure **Origin path** is `/live`, with no
  slash at the end.
- **Behaviors** tab: select the default behavior and choose **Edit**. **Viewer protocol policy** should
  be **Redirect HTTP to HTTPS**, and the cache policy `CachingOptimized`. Under **Function
  associations**, set **Viewer request** to **CloudFront Functions** and `vehicle-insurance-spa-rewrite`. Save.

Write down the **distribution id** (it starts with `E`) and the **distribution domain name** (it ends
with `.cloudfront.net`). The address shows an "Access denied" error until the first deployment.

### 4. Check the bucket policy

Open the bucket in S3, then **Permissions > Bucket policy**. CloudFront normally adds a policy. Edit
it to match this one, so that CloudFront can read only the live site:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "AllowCloudFront",
      "Effect": "Allow",
      "Principal": { "Service": "cloudfront.amazonaws.com" },
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::BUCKET/live/*",
      "Condition": {
        "StringEquals": {
          "AWS:SourceArn": "arn:aws:cloudfront::ACCOUNT_ID:distribution/DISTRIBUTION_ID"
        }
      }
    }
  ]
}
```

### 5. Add GitHub as an identity provider

An account needs this only once. Open **IAM > Identity providers**. If
`token.actions.githubusercontent.com` is already listed, go to step 6. Otherwise:

1. Choose **Add provider**, then **OpenID Connect**.
2. Provider URL: `https://token.actions.githubusercontent.com`
3. Audience: `sts.amazonaws.com`
4. Choose **Add provider**.

### 6. Create the role for GitHub

First, the role:

1. Open **IAM > Roles > Create role** and choose **Web identity**.
2. Identity provider: `token.actions.githubusercontent.com`. Audience: `sts.amazonaws.com`.
3. GitHub organization: `hrithikparab-lgtm`. Repository: `vehicle-insurance-portal`. Branch: `main`.
   Fill in all three, or other repositories or branches could use the role. Choose **Next**.
4. On the permissions page, do not select a policy. Open **Permissions boundary**, choose to use a
   boundary, and select the one your administrator gave you for GitHub deploy roles. It cannot be
   left out. Choose **Next**.
5. Name the role `github-deploy-vehicle-insurance-web`. The name must start with `github-deploy-`.
6. Under **Tags**, add `ProjectName` and `ProjectOwner`, then choose **Create role**.

Then give it its permissions. Open the role, choose **Add permissions > Create inline policy > JSON**,
paste this, and name it `deploy`:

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

A permissions boundary is an upper limit. The role can do only what both this policy and the boundary
allow, so the boundary must also allow these S3 and CloudFront actions.

Last, check that the condition on the role's **Trust relationships** tab has these values:

```json
"token.actions.githubusercontent.com:aud": "sts.amazonaws.com",
"token.actions.githubusercontent.com:sub": "repo:hrithikparab-lgtm/vehicle-insurance-portal:ref:refs/heads/main"
```

Write down the role's **ARN**.

If the repository is renamed or moved to another GitHub owner, update `sub` in the same change, or
deployments stop. GitHub also adds numeric ids to it after a move:
`repo:OWNER@OWNER_ID/REPO@REPO_ID:ref:refs/heads/main`
([GitHub reference](https://docs.github.com/en/actions/reference/security/oidc)).

## First deployment

### 7. Add the GitHub variables

In the GitHub repository, open **Settings > Secrets and variables > Actions > Variables** and choose
**New repository variable** for each of these. None is a secret. Until `AWS_DEPLOY_ROLE_ARN` exists,
the deploy job is skipped.

| Variable | Value |
|---|---|
| `S3_BUCKET` | Bucket name |
| `CLOUDFRONT_DISTRIBUTION_ID` | Distribution id |
| `SITE_URL` | `https://` followed by the distribution domain name |
| `AWS_DEPLOY_ROLE_ARN` | Role ARN. Add this one last |
| `AWS_REGION` | Optional, default `ap-south-1` |
| `VITE_API_BASE` | Optional, default `https://vehicle-insurance-api-jigi.onrender.com` |

The deployment and its checks do not need the API. Without it the pages open but show no premium. To
use the API from the new address, add that address to the API's `FRONTEND_ORIGIN` list.

If the site is reachable only by VPN or from the office, leave `SITE_URL` empty. GitHub's runners
cannot reach it, so only failed uploads are rolled back automatically.

### 8. Deploy and prove rollback

1. Merge the pull request that adds this workflow. In **Actions > Website**, the run should finish
   green. Open `SITE_URL`, and then `SITE_URL/policy`.
2. **Second release:** merge a small visible change, such as the page title in `frontend/index.html`.
   Check that it appears.
3. **Manual rollback:** run the workflow with `previous` (see below). The old title should return.
   Run it again with `previous` to go back to the newer release.
4. **Automatic rollback:** merge a change that adds `<link rel="icon" href="/missing.png" />` to the
   `<head>` of `frontend/index.html`. The run should fail with a message that the site is back on the
   earlier release, and the site should keep working. Then revert that change.

While Render auto-deploy is on, these test changes also reach the Render copies of the site. They are
harmless there.

### If something fails

| Message | Likely cause |
|---|---|
| `Not authorized to perform sts:AssumeRoleWithWebIdentity` | The role's trust condition does not match the repository or branch (step 6), or the provider is missing (step 5) |
| Access denied when creating the bucket or role | A missing or misspelled tag. For the role, also a wrong name or a missing boundary (step 6) |
| `AccessDenied` on an S3 or CloudFront action during a deployment | A wrong bucket, account or distribution id in the role's policy, or a boundary that does not allow the action (step 6) |
| Site shows "Access denied" after a deployment | Origin path is not `/live` (step 3), or the bucket policy is wrong (step 4) |
| `/policy does not return the app` | The function is not published or not attached (steps 2 and 3) |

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
