# (source 용) GH_TOKEN 이 있으면 이 셸과 자식 git 에만 GitHub 자격을 준다 — 디스크(.git/config)에는 남기지 않는다.
# checkout 은 persist-credentials: false 라, push 하는 단계(daily.yml, kaggle-commit.sh)만 이것을 부른다.
if [ -n "${GH_TOKEN:-}" ]; then
  auth=$(printf 'x-access-token:%s' "$GH_TOKEN" | base64 | tr -d '\r\n')
  [ -z "${GITHUB_ACTIONS:-}" ] || echo "::add-mask::$auth"
  export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=http.https://github.com/.extraheader GIT_CONFIG_VALUE_0="AUTHORIZATION: basic $auth"
  unset auth GH_TOKEN
fi
