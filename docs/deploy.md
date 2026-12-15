# Deploying ScopeCatch

This is a private demo setup for one user. **The app has no login, so don't give it a public address.** Anyone who can open it
can approve change orders.

> **What has been tested:** the Dockerfile's install, build and start steps, run in a clean folder on a Mac. The image
> itself, the Kubernetes files and the AWS files have not been run. CI builds the image and tests the Kubernetes files on a
> throwaway cluster once the repository is on GitHub. The API provider has only been tested against a stand-in server.

A server has no Claude login, so it needs an API key and is billed for use. The daily limit is $5 at list prices. The
saved evals were recorded through the command line, so check the API first, with `ANTHROPIC_API_KEY` set. This calls the model for all 40 cases, and
replaces their saved replies:

```sh
SCOPECATCH_PROVIDER=api npm run eval -- --live
```

## Docker

```sh
docker build -t scopecatch:dev .
docker run --rm --init -p 127.0.0.1:4317:4317 -e SCOPECATCH_HOST=0.0.0.0 -e ANTHROPIC_API_KEY \
  -v scopecatch-data:/data --name scopecatch scopecatch:dev
docker exec scopecatch node packages/core/scripts/seed.ts     # in another terminal, the first time
```

Keep `127.0.0.1:` in `-p`. Without it, the app is open to your network. Stop it with `docker stop -t 510 scopecatch`, so a run
in progress can finish.

## Kubernetes

```sh
kubectl apply -f deploy/k8s/namespace.yaml
kubectl -n scopecatch create secret generic scopecatch --from-file=anthropic-api-key=./key.txt
kubectl apply -k deploy/k8s
kubectl -n scopecatch exec deploy/scopecatch -- node packages/core/scripts/seed.ts
kubectl -n scopecatch port-forward deploy/scopecatch 4317
```

Then open http://127.0.0.1:4317. `key.txt` should hold only the key, with no line break at the end; delete it afterwards.

- **There is no Service or Ingress.** The app listens only inside its pod, so access needs permission to the cluster.
- **There is one copy, and updates cause a short outage.** The database is files on one disk, so the old copy has to stop first.
- **Updates wait for a run to finish,** up to 8.5 minutes.

## AWS

Needs the `aws`, `eksctl`, `kubectl` and `docker` commands. **Creating the cluster starts charges that continue until you delete
it,** for the cluster itself, a server and a disk, even when nobody uses the app.

```sh
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
REGISTRY=$ACCOUNT.dkr.ecr.ap-northeast-1.amazonaws.com

aws ecr create-repository --repository-name scopecatch --region ap-northeast-1
aws ecr get-login-password --region ap-northeast-1 | docker login --username AWS --password-stdin $REGISTRY
docker build --platform linux/amd64 -t $REGISTRY/scopecatch:v1 .
docker push $REGISTRY/scopecatch:v1

eksctl create cluster -f deploy/aws/cluster.yaml
```

Put your account number in `deploy/aws/kustomization.yaml`, then follow the Kubernetes steps with `deploy/aws` in place of
`deploy/k8s` in the `apply -k` line.

To remove everything, including the data:

```sh
kubectl delete namespace scopecatch     # first, so the disk is deleted too
eksctl delete cluster -f deploy/aws/cluster.yaml
aws ecr delete-repository --repository-name scopecatch --region ap-northeast-1 --force
```
