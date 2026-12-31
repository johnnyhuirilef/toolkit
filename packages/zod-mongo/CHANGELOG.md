# Changelog

## [0.12.1](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.12.0...mongo-v0.12.1) (2026-12-31)


### Bug Fixes

* **mongo:** accept a union of one variant with the package zod 3.25 ([#185](https://github.com/johnnyhuirilef/toolkit/issues/185)) ([622dbaf](https://github.com/johnnyhuirilef/toolkit/commit/622dbaf01633b79a53798b7ab2d1cbad612707f4))


### Documentation

* **mongo:** credit Scott for the one-variant recipe ([#187](https://github.com/johnnyhuirilef/toolkit/issues/187)) ([746878d](https://github.com/johnnyhuirilef/toolkit/commit/746878dc9b8e5c81b84e45e6ca6d84b3106840fd))

## [0.12.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.11.3...mongo-v0.12.0) (2026-12-30)


### Features

* **mongo:** ask for a whole variant when a union is updated ([#182](https://github.com/johnnyhuirilef/toolkit/issues/182)) ([83eb8d8](https://github.com/johnnyhuirilef/toolkit/commit/83eb8d80d6f2ca1fdf69bca72c3c6bc1e02a5117))
* **mongo:** limit a repository to one variant of a union ([#183](https://github.com/johnnyhuirilef/toolkit/issues/183)) ([70c01c7](https://github.com/johnnyhuirilef/toolkit/commit/70c01c7d5ae1752d976f9e86fd4001b030445e4e))


### Bug Fixes

* **mongo:** keep stored values behind a transform and inside an intersection ([#180](https://github.com/johnnyhuirilef/toolkit/issues/180)) ([172752c](https://github.com/johnnyhuirilef/toolkit/commit/172752cbdc5644af0f6e4e7c99f7e018b2e02d81))
* **mongo:** keep stored values when a union is updated ([#178](https://github.com/johnnyhuirilef/toolkit/issues/178)) ([eab655d](https://github.com/johnnyhuirilef/toolkit/commit/eab655dc1f69288695f6f36d26bc91e7a38b1f66))
* **nest-mongo:** accept version 0.12 of @code-lovers/mongo ([#184](https://github.com/johnnyhuirilef/toolkit/issues/184)) ([517b181](https://github.com/johnnyhuirilef/toolkit/commit/517b18145e604d23dc640351546bf4cdf46e05e4))


### Tests

* **mongo:** check the stored documents instead of the calls to the driver ([#181](https://github.com/johnnyhuirilef/toolkit/issues/181)) ([e15c783](https://github.com/johnnyhuirilef/toolkit/commit/e15c783bb9767c9690a5c14a942b256f162d8d2e))

## [0.11.3](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.11.2...mongo-v0.11.3) (2026-12-30)


### Documentation

* **mongo:** add a guide, a rule and a prompt to move from ts-valid-mongodb ([#175](https://github.com/johnnyhuirilef/toolkit/issues/175)) ([64ed5d4](https://github.com/johnnyhuirilef/toolkit/commit/64ed5d4d0d766b17e1863e69732e52dd151afbd1))

## [0.11.2](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.11.1...mongo-v0.11.2) (2026-12-30)


### Bug Fixes

* **mongo:** add a rule and a prompt that fix the generated index migrations ([#172](https://github.com/johnnyhuirilef/toolkit/issues/172)) ([8b071a2](https://github.com/johnnyhuirilef/toolkit/commit/8b071a220644cb14cb698734503e22c67255d91a))

## [0.11.1](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.11.0...mongo-v0.11.1) (2026-12-29)


### Bug Fixes

* **mongo:** drop only the indexes of the migration when it is undone ([#171](https://github.com/johnnyhuirilef/toolkit/issues/171)) ([6d901dc](https://github.com/johnnyhuirilef/toolkit/commit/6d901dc4c1eb24efd8a2b905af69e2f8b5d6650d))
* **mongo:** keep the order of an index when a field name is a whole number ([#169](https://github.com/johnnyhuirilef/toolkit/issues/169)) ([e609cf2](https://github.com/johnnyhuirilef/toolkit/commit/e609cf2c3b88c30448694c693e28882001988a8a))

## [0.11.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.10.0...mongo-v0.11.0) (2026-12-29)


### Features

* **mongo:** add a database in memory for unit tests ([#166](https://github.com/johnnyhuirilef/toolkit/issues/166)) ([e47c4ae](https://github.com/johnnyhuirilef/toolkit/commit/e47c4ae316467d456c279bf078653266c5de9aa2)), closes [#72](https://github.com/johnnyhuirilef/toolkit/issues/72)


### Bug Fixes

* **mongo:** compare NaN and check operands as MongoDB in the in-memory database ([#168](https://github.com/johnnyhuirilef/toolkit/issues/168)) ([4486753](https://github.com/johnnyhuirilef/toolkit/commit/4486753acba189d969357dbc989c845b96d7c791))


### Documentation

* show how to log the commands, and correct the supported versions ([#164](https://github.com/johnnyhuirilef/toolkit/issues/164)) ([0470d6e](https://github.com/johnnyhuirilef/toolkit/commit/0470d6e9d8129e6462b3d96906ebd00d33854010))

## [0.10.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.9.0...mongo-v0.10.0) (2026-12-29)


### ⚠ BREAKING CHANGES

* **mongo:** reads refuse `sort`, `limit` and `skip` inside `options`, a `limit` or `skip` that is not a whole number from 0, and a `sort` that is not an object. See "sort, limit and skip outside the options" in MIGRATION.md.

### Features

* **mongo:** give every read the same rules, with and without relations ([#157](https://github.com/johnnyhuirilef/toolkit/issues/157)) ([8c9ab44](https://github.com/johnnyhuirilef/toolkit/commit/8c9ab446756ce3f85f7b3cd79d2ffd1040b53b07))


### Bug Fixes

* **mongo:** keep the find options when no relation is asked for ([#156](https://github.com/johnnyhuirilef/toolkit/issues/156)) ([2c20b81](https://github.com/johnnyhuirilef/toolkit/commit/2c20b81eb16e6c1d56779720b10dd6ad84fa122c))


### Documentation

* **mongo:** show how to keep two saves from overwriting each other ([#154](https://github.com/johnnyhuirilef/toolkit/issues/154)) ([b51331d](https://github.com/johnnyhuirilef/toolkit/commit/b51331da608e069539db4391d12a53b3bf085faf))


### Code Refactoring

* **mongo:** gather both ways to load relations in one module ([#159](https://github.com/johnnyhuirilef/toolkit/issues/159)) ([ade1560](https://github.com/johnnyhuirilef/toolkit/commit/ade15602ea5c68647273da79738ddb6f4922fc25))
* **mongo:** keep the types that walk a document in their own module ([#160](https://github.com/johnnyhuirilef/toolkit/issues/160)) ([7b3b6cf](https://github.com/johnnyhuirilef/toolkit/commit/7b3b6cf41f99505bd4bf02393188a5eb9249bd5c))
* **mongo:** pass every filter through one step before MongoDB ([#158](https://github.com/johnnyhuirilef/toolkit/issues/158)) ([9d0ff24](https://github.com/johnnyhuirilef/toolkit/commit/9d0ff24aff7aced33206a5f5b9c2a4b204022609))

## [0.9.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.8.0...mongo-v0.9.0) (2026-12-29)


### Features

* **mongo:** give a value to the fields an update does not send ([#152](https://github.com/johnnyhuirilef/toolkit/issues/152)) ([1663fa0](https://github.com/johnnyhuirilef/toolkit/commit/1663fa04cffb5e9387fd526bba864f1fa130fd59))
* **mongo:** read a large collection with pages ([#151](https://github.com/johnnyhuirilef/toolkit/issues/151)) ([eaca164](https://github.com/johnnyhuirilef/toolkit/commit/eaca164d3e4dc4b1906e6d9fe560cb9b7a5f8ce6))
* **mongo:** read page by page with after ([#147](https://github.com/johnnyhuirilef/toolkit/issues/147)) ([f00bff8](https://github.com/johnnyhuirilef/toolkit/commit/f00bff89d62a48e122fa552718208fcdbd5a2db3))


### Bug Fixes

* **mongo:** explain what to do with an async rule of the schema ([#146](https://github.com/johnnyhuirilef/toolkit/issues/146)) ([06ea564](https://github.com/johnnyhuirilef/toolkit/commit/06ea5648b92997e3de3080720b72af2346c86573))
* **mongo:** sort by asc and desc in a read with relations ([#149](https://github.com/johnnyhuirilef/toolkit/issues/149)) ([8e97bc4](https://github.com/johnnyhuirilef/toolkit/commit/8e97bc423637ff48b249d752245ec1cade29e494))


### Documentation

* **mongo:** show how to build a query from client input ([#150](https://github.com/johnnyhuirilef/toolkit/issues/150)) ([c3f3ace](https://github.com/johnnyhuirilef/toolkit/commit/c3f3acebbfe90af472ae7434ef88402dd2b8cb4e))

## [0.8.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.7.0...mongo-v0.8.0) (2026-12-28)


### ⚠ BREAKING CHANGES

* **mongo:** reads refuse the projection option. Use fields: { name: true } instead.
* **mongo:** updateRaw is now unsafeUpdateMany.
* **mongo:** updateById, updateOne and updateMany no longer accept `upsert` or `includeResultMetadata`. Use upsertOne, upsertById or updateRaw.

### Features

* **mongo:** choose the fields of a read, and type the result ([#145](https://github.com/johnnyhuirilef/toolkit/issues/145)) ([54f2824](https://github.com/johnnyhuirilef/toolkit/commit/54f2824ae12a6d380bfc4acc5319c17b2fb0d4ec))
* **mongo:** describe the change of a field inside an update ([#142](https://github.com/johnnyhuirilef/toolkit/issues/142)) ([b0e6af3](https://github.com/johnnyhuirilef/toolkit/commit/b0e6af3229277a214d056477207d92c75b16db71))


### Bug Fixes

* **mongo:** refuse options that break the result of an update ([#141](https://github.com/johnnyhuirilef/toolkit/issues/141)) ([51be536](https://github.com/johnnyhuirilef/toolkit/commit/51be5369077d32b26329a86ad9f2ce2fbbb878e1))

## [0.7.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.6.0...mongo-v0.7.0) (2026-12-28)


### Features

* **mongo:** filter documents by their relations ([#136](https://github.com/johnnyhuirilef/toolkit/issues/136)) ([34ab4cd](https://github.com/johnnyhuirilef/toolkit/commit/34ab4cd14137e2badcd1184c0f111853dcc335a8))
* **mongo:** list the relations without a declared index ([#138](https://github.com/johnnyhuirilef/toolkit/issues/138)) ([4961667](https://github.com/johnnyhuirilef/toolkit/commit/4961667a137d3eed803bd453d1440511f052c6b6))
* **mongo:** load a relation with a second query ([#133](https://github.com/johnnyhuirilef/toolkit/issues/133)) ([745072c](https://github.com/johnnyhuirilef/toolkit/commit/745072c50c187480aa831141c67ffb3edb68346a))


### Bug Fixes

* **mongo:** load documents whose array of ids also has a null ([#135](https://github.com/johnnyhuirilef/toolkit/issues/135)) ([d2cd49b](https://github.com/johnnyhuirilef/toolkit/commit/d2cd49bb7bd0db05220713cc0611c1df5177b5e9))
* **mongo:** reject filter operators that do not exist ([#137](https://github.com/johnnyhuirilef/toolkit/issues/137)) ([e7a89aa](https://github.com/johnnyhuirilef/toolkit/commit/e7a89aae007df2295465602fded05c09daffb895))


### Documentation

* compare the library with its alternatives ([#131](https://github.com/johnnyhuirilef/toolkit/issues/131)) ([e782c6d](https://github.com/johnnyhuirilef/toolkit/commit/e782c6dc9e733af87863b887a7bffb962fb1b492))
* update the migration guides and add one from the driver ([#140](https://github.com/johnnyhuirilef/toolkit/issues/140)) ([d70999b](https://github.com/johnnyhuirilef/toolkit/commit/d70999bad0fef461cc99aa997b7d0dcae99562bd))


### Performance Improvements

* **mongo:** read every document in a single batch ([#132](https://github.com/johnnyhuirilef/toolkit/issues/132)) ([ffe6b5e](https://github.com/johnnyhuirilef/toolkit/commit/ffe6b5e5aeb990fbef7fd67fbec3880d761150a8))

## [0.6.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.5.1...mongo-v0.6.0) (2026-12-27)


### Features

* **nest-mongo:** register repositories that load relations ([#129](https://github.com/johnnyhuirilef/toolkit/issues/129)) ([181cb93](https://github.com/johnnyhuirilef/toolkit/commit/181cb9323fc19e0287bd67d23acfd6f9ee8669bc))
* **zod-mongo:** load related documents with typed relations ([#127](https://github.com/johnnyhuirilef/toolkit/issues/127)) ([b68d17a](https://github.com/johnnyhuirilef/toolkit/commit/b68d17a679c83705990e8afe4c2174ab7365eda3))


### Documentation

* **zod-mongo:** add a guide to migrate from Mongoose ([#126](https://github.com/johnnyhuirilef/toolkit/issues/126)) ([c7e8f67](https://github.com/johnnyhuirilef/toolkit/commit/c7e8f6766af548d12c14c8a4828565367513a3f0))

## [0.5.1](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.5.0...mongo-v0.5.1) (2026-12-25)


### Documentation

* document support for the MongoDB driver 8 ([ba82c35](https://github.com/johnnyhuirilef/toolkit/commit/ba82c35d8fb3e0c406f0d93f20eac324affb7d2c))

## [0.5.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.4.3...mongo-v0.5.0) (2026-12-25)


### ⚠ BREAKING CHANGES

* declarative collection API under the @code-lovers scope ([#112](https://github.com/johnnyhuirilef/toolkit/issues/112))

### Features

* declarative collection API under the [@code-lovers](https://github.com/code-lovers) scope ([#112](https://github.com/johnnyhuirilef/toolkit/issues/112)) ([d106954](https://github.com/johnnyhuirilef/toolkit/commit/d106954de651fb91a558085b3ea70b825913beaa))
* ship migration rules and an agent prompt with each package ([#115](https://github.com/johnnyhuirilef/toolkit/issues/115)) ([8b3e73e](https://github.com/johnnyhuirilef/toolkit/commit/8b3e73e4c32163b0f270ec830f65e0a9207c4017))
* **zod-mongo:** validate defineCollection and createRepository arguments at runtime ([#109](https://github.com/johnnyhuirilef/toolkit/issues/109)) ([67ffc5b](https://github.com/johnnyhuirilef/toolkit/commit/67ffc5b6fac48ff910c7a96279adcba3ef2adbfd))


### Documentation

* document the hexagonal/clean-architecture adapter pattern ([#102](https://github.com/johnnyhuirilef/toolkit/issues/102)) ([4903231](https://github.com/johnnyhuirilef/toolkit/commit/49032313a78a98a00f23c93552f44bead5740c78))

## [0.4.3](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.4.2...mongo-v0.4.3) (2026-07-10)


### Code Refactoring

* **zod-mongo:** rename defineCollection's id-strategy param to idStrategy ([#98](https://github.com/johnnyhuirilef/toolkit/issues/98)) ([96d87f1](https://github.com/johnnyhuirilef/toolkit/commit/96d87f10a94f1ea861e51c610c33a9e828cf8efc))

## [0.4.2](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.4.1...mongo-v0.4.2) (2026-07-10)


### Bug Fixes

* **zod-mongo:** stop silently corrupting _id for the 'string' id strategy ([#93](https://github.com/johnnyhuirilef/toolkit/issues/93)) ([8e193bd](https://github.com/johnnyhuirilef/toolkit/commit/8e193bd30a02a33e52838fd50d239715522ca1b1))

## [0.4.1](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.4.0...mongo-v0.4.1) (2026-07-02)


### Bug Fixes

* **nest-zod-mongo:** stop leaking raw driver errors in health checks ([#86](https://github.com/johnnyhuirilef/toolkit/issues/86)) ([c54b485](https://github.com/johnnyhuirilef/toolkit/commit/c54b4859458f466f5da3ea51cfb8661b1a78f020)), closes [#64](https://github.com/johnnyhuirilef/toolkit/issues/64)
* upsert id error propagation, peer range, license ([#74](https://github.com/johnnyhuirilef/toolkit/issues/74)) ([7555a39](https://github.com/johnnyhuirilef/toolkit/commit/7555a3932373f77fe9d6e53498b8a13400b15322)), closes [#59](https://github.com/johnnyhuirilef/toolkit/issues/59)
* **zod-mongo:** map driver network failures to DbErrorKind 'connection' ([#84](https://github.com/johnnyhuirilef/toolkit/issues/84)) ([c53c77c](https://github.com/johnnyhuirilef/toolkit/commit/c53c77c3f4cb922650320a2b51e4c697b8ef56a0)), closes [#65](https://github.com/johnnyhuirilef/toolkit/issues/65)


### Miscellaneous

* enforce test conventions with lint rule and duplicate removal ([#80](https://github.com/johnnyhuirilef/toolkit/issues/80)) ([b7a5d58](https://github.com/johnnyhuirilef/toolkit/commit/b7a5d584cd85936f7a1f0afd021e077bea89288a))
* fix stale docs and drop dead rollup config ([#87](https://github.com/johnnyhuirilef/toolkit/issues/87)) ([ea4418d](https://github.com/johnnyhuirilef/toolkit/commit/ea4418d7a01ecff891db4ec2adc9bc3729221bd6)), closes [#66](https://github.com/johnnyhuirilef/toolkit/issues/66)


### Documentation

* add SECURITY.md and NoSQL injection guidance for unvalidated filters ([#85](https://github.com/johnnyhuirilef/toolkit/issues/85)) ([9678a67](https://github.com/johnnyhuirilef/toolkit/commit/9678a67cc5f3a2ff3eae0678e69bf39b2741f1e6))


### Code Refactoring

* **zod-mongo:** narrow driver dependencies to structural types ([#89](https://github.com/johnnyhuirilef/toolkit/issues/89)) ([a64dcdd](https://github.com/johnnyhuirilef/toolkit/commit/a64dcdd3f583f30789b133b39942a347308f6cd0)), closes [#82](https://github.com/johnnyhuirilef/toolkit/issues/82)


### Tests

* **zod-mongo:** add dedicated unit coverage for write, delete, and aggregate paths ([#77](https://github.com/johnnyhuirilef/toolkit/issues/77)) ([1ff1500](https://github.com/johnnyhuirilef/toolkit/commit/1ff1500ed488678b93d4dc3e3fe23de466fc852c)), closes [#67](https://github.com/johnnyhuirilef/toolkit/issues/67)

## [0.4.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.3.0...mongo-v0.4.0) (2026-06-29)


### Features

* **zod-mongo:** add FindOptions to reads and driver options to updates ([#42](https://github.com/johnnyhuirilef/toolkit/issues/42) [#45](https://github.com/johnnyhuirilef/toolkit/issues/45)) ([#48](https://github.com/johnnyhuirilef/toolkit/issues/48)) ([a0cebca](https://github.com/johnnyhuirilef/toolkit/commit/a0cebca7076afbc20724030062585508daa5757c))
* **zod-mongo:** add query() composable read builder ([#44](https://github.com/johnnyhuirilef/toolkit/issues/44)) ([#51](https://github.com/johnnyhuirilef/toolkit/issues/51)) ([d3debd5](https://github.com/johnnyhuirilef/toolkit/commit/d3debd5f410830a7d7fd80c2dfe34ebe343349ea))
* **zod-mongo:** add session() proxy for ClientSession threading ([#46](https://github.com/johnnyhuirilef/toolkit/issues/46)) ([#52](https://github.com/johnnyhuirilef/toolkit/issues/52)) ([396ebfc](https://github.com/johnnyhuirilef/toolkit/commit/396ebfcfd8ba1411842a790cd8d1c91919e58d14))
* **zod-mongo:** add updateRaw for atomic MongoDB operations ([#50](https://github.com/johnnyhuirilef/toolkit/issues/50)) ([119354f](https://github.com/johnnyhuirilef/toolkit/commit/119354f693593529bad20fe78e694d255fac960b))


### Documentation

* update READMEs — badges, Node 22, Acknowledgements, legacy package ([#56](https://github.com/johnnyhuirilef/toolkit/issues/56)) ([3af9517](https://github.com/johnnyhuirilef/toolkit/commit/3af9517a3b00730b0247ddedae767a078c02dc21))

## [0.3.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.2.4...mongo-v0.3.0) (2026-06-28)


### Features

* **zod-mongo:** add count and exists methods to Repository ([#37](https://github.com/johnnyhuirilef/toolkit/issues/37)) ([021fb7c](https://github.com/johnnyhuirilef/toolkit/commit/021fb7c35705ee8863b149381546ea7f2cbad687)), closes [#31](https://github.com/johnnyhuirilef/toolkit/issues/31)
* **zod-mongo:** add upsertById and upsertOne to Repository ([#38](https://github.com/johnnyhuirilef/toolkit/issues/38)) ([6a7817d](https://github.com/johnnyhuirilef/toolkit/commit/6a7817d1aeb6877d1792d547e7f66b2cb50d4437))


### Bug Fixes

* **zod-mongo:** broaden mongodb peer dep to &gt;=5.0.0 ([47bf9b3](https://github.com/johnnyhuirilef/toolkit/commit/47bf9b322d2fc60911513163802770d0a9df0fa6)), closes [#34](https://github.com/johnnyhuirilef/toolkit/issues/34)


### Code Refactoring

* **zod-mongo:** replace try/catch in parseSchema with tryit ([f3afb21](https://github.com/johnnyhuirilef/toolkit/commit/f3afb213feaa346e0775d2bed0c11b571c4bd6ff)), closes [#31](https://github.com/johnnyhuirilef/toolkit/issues/31)


### Tests

* **zod-mongo:** add missing ID strategy coverage + validate ZodCompat _id ([#29](https://github.com/johnnyhuirilef/toolkit/issues/29)) ([57ab0af](https://github.com/johnnyhuirilef/toolkit/commit/57ab0af23462bf9d2d25f48ade606c58e86c4772))

## [0.2.4](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.2.3...mongo-v0.2.4) (2026-06-25)


### Bug Fixes

* **zod-mongo:** declare zod peer dep as required in peerDependenciesMeta ([2ed070b](https://github.com/johnnyhuirilef/toolkit/commit/2ed070b14ed8a984ca1c58ee0b6ce4dd4ebed2d4))

## [0.2.3](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.2.2...mongo-v0.2.3) (2026-06-25)


### Bug Fixes

* **zod-mongo:** broaden zod peer dependency to support zod v5 ([6b6a3c6](https://github.com/johnnyhuirilef/toolkit/commit/6b6a3c6e4596d71331b9f7440d25167d21d3e53f))

## [0.2.2](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.2.1...mongo-v0.2.2) (2026-06-25)


### Bug Fixes

* **zod-mongo:** add funding field to package metadata ([ff4e95f](https://github.com/johnnyhuirilef/toolkit/commit/ff4e95fd1dea3bd0b48a523fe2d8185fb56af092))

## [0.2.1](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.2.0...mongo-v0.2.1) (2026-06-25)


### Bug Fixes

* **zod-mongo:** add missing npm keywords for discoverability ([f52dc3d](https://github.com/johnnyhuirilef/toolkit/commit/f52dc3da7243ce4077347348d076f6477084220c))

## [0.2.0](https://github.com/johnnyhuirilef/toolkit/compare/mongo-v0.1.0...mongo-v0.2.0) (2026-06-25)


### Features

* add @wenu/mongo and @wenu/nest-mongo packages ([#17](https://github.com/johnnyhuirilef/toolkit/issues/17)) ([8635018](https://github.com/johnnyhuirilef/toolkit/commit/8635018605ab53468feb0257173e39126cecdcb2))
