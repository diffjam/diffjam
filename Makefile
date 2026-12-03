.PHONY:  dist test

clean:
	rm -rf dist
	rm -rf lib

dist: clean
	./publish-executables.sh

prepublish:
	# prepublish targets
	pnpm build

lint:
	./node_modules/.bin/eslint '*.js' '**/*.js'

test:
	pnpm mocha

ci-diffjam:
	node index.js count --ci
