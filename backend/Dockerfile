FROM node:22-alpine

# PDF の日本語フォント。版を固定し（google/fonts の commit）、中身を sha256 で確かめる。
# フォントを新しくするときは、FONT_COMMIT と FONT_SHA256 を一緒に変える。
ARG FONT_COMMIT=4662aa00aa3cbe69de11428b65ead922c2ab9683
ARG FONT_SHA256=c2f3b4d463500a2ddcd3849cded1fceeb9fd6d1c32e6cbecd568453ba50fc68f
RUN apk upgrade --no-cache \
	&& apk add --no-cache tzdata font-noto-cjk wget \
	&& mkdir -p /usr/src/app/fonts \
	&& wget -O /usr/src/app/fonts/NotoSansJP-Variable.ttf "https://github.com/google/fonts/raw/${FONT_COMMIT}/ofl/notosansjp/NotoSansJP%5Bwght%5D.ttf" \
	&& echo "${FONT_SHA256}  /usr/src/app/fonts/NotoSansJP-Variable.ttf" | sha256sum -c -
ENV TZ=Asia/Tokyo

WORKDIR /usr/src/app

COPY package*.json ./
# package-lock.json の版どおりに入れる（ビルドのたびに版が変わらないように）
# 動かすのに npm は要らない。npm 自体の部品の脆弱性が残らないように消す
RUN npm ci --omit=dev \
	&& rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
		/usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack /opt/yarn-* \
		/usr/local/bin/yarn /usr/local/bin/yarnpkg /root/.npm

COPY . .

# root で動かさない（node:22-alpine にある node ユーザー、uid 1000）。
# 書き込むのは archive/（compose で ./archive を付ける）だけ。ホストの ./archive は uid 1000 が書ける必要がある。
RUN mkdir -p /usr/src/app/archive && chown node:node /usr/src/app/archive
USER node

EXPOSE 8080
CMD [ "node", "server.js" ]
