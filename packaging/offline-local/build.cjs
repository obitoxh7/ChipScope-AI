const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),{createRequire,isBuiltin}=require('node:module');
const {execFileSync}=require('node:child_process');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex'),root=path.resolve(__dirname,'../..');
(async()=>{
  const build4=process.argv.length===3&&process.argv[2]==='--build4',build6=process.argv.length===3&&process.argv[2]==='--build6',build7=process.argv.length===3&&process.argv[2]==='--build7';if(process.argv.length>2&&!build4&&!build6&&!build7)throw Error('Unsupported build arguments');
  const versioned=build6||build7,sourceCommit=versioned?execFileSync('git',['rev-parse','HEAD'],{cwd:root,encoding:'utf8'}).trim():undefined;
  if(versioned&&execFileSync('git',['status','--porcelain','--untracked-files=normal'],{cwd:root,encoding:'utf8'}).trim())throw Error('Versioned release requires reviewed committed source; working tree is not clean');
  const date=new Date().toISOString().slice(0,10).replace(/-/g,'');
  const releases=path.join(root,build7?'release/offline-local-20261022':build6?'release/offline-local-'+date:build4?'release/offline-local-20261016':'release/offline-local-20261013');fs.mkdirSync(releases,{recursive:true});let index=build7?7:build6?6:build4?4:1;if(!versioned)while(fs.existsSync(path.join(releases,'build-'+index)))index++;const output=path.join(releases,'build-'+index);fs.mkdirSync(output);
  const {build:viteBuild}=await import('vite');await viteBuild({root,mode:'offline-local',envFile:false,build:{outDir:path.join(output,'web'),emptyOutDir:false}});
  const esbuild=require('esbuild'),imports=new Set();
  for(const [entry,file]of [['server.ts','server.cjs'],['packaging/offline-local/preflight.ts','preflight.cjs']]){const result=await esbuild.build({absWorkingDir:root,entryPoints:[entry],outfile:path.join(output,file),bundle:true,platform:'node',format:'cjs',packages:'external',minify:true,sourcemap:false,metafile:true});for(const item of Object.values(result.metafile.outputs))for(const imp of item.imports)if(imp.external&&!isBuiltin(imp.path))imports.add(imp.path);}
  for(const file of ['launch.cjs','Launch.ps1','offline-guard.cjs'])fs.copyFileSync(path.join(__dirname,file),path.join(output,file),fs.constants.COPYFILE_EXCL);
  fs.copyFileSync(path.join(__dirname,build7?'BUILD7.md':build6?'BUILD6.md':'README.md'),path.join(output,'README.md'),fs.constants.COPYFILE_EXCL);
  if(build4||versioned)fs.copyFileSync(path.join(__dirname,'launch_chipscope_demo.cmd'),path.join(output,'launch_chipscope_demo.cmd'),fs.constants.COPYFILE_EXCL);
  if(build4)fs.copyFileSync(path.join(root,'FINAL_PROJECT_DEFENSE.md'),path.join(output,'FINAL_PROJECT_DEFENSE.md'),fs.constants.COPYFILE_EXCL);
  const requireHere=createRequire(path.join(output,'server.cjs')),externalModules=[...imports].sort().map(name=>{const entry=requireHere.resolve(name);return {name,sha256:hash(fs.readFileSync(entry))};});
  const files=[];function visit(dir){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name),s=fs.lstatSync(file);if(s.isSymbolicLink())throw Error('Build link refused');if(s.isDirectory())visit(file);else{const b=fs.readFileSync(file);files.push({path:path.relative(output,file).split(path.sep).join('/'),size:b.length,sha256:hash(b)});}}}visit(output);
  const manifest={schemaVersion:1,profile:'compiled-offline-local-node',...(versioned?{release:build7?'build-7':'build-6',sourceCommit,buildRecipeSha256:hash(fs.readFileSync(__filename)),builtAt:new Date().toISOString()}:{}),nodeMajor:Number(process.versions.node.split('.')[0]),nodeVersionBuilt:process.version,packageLockSha256:hash(fs.readFileSync(path.join(root,'package-lock.json'))),externalModules,files,privateDataIncluded:false,nodeModulesIncluded:false,sourceEntrySha256:hash(fs.readFileSync(path.join(root,'server.ts')))};
  fs.writeFileSync(path.join(output,'release-manifest.json'),JSON.stringify(manifest,null,2),{flag:'wx'});console.log('OFFLINE_PACKAGE '+path.relative(root,output).split(path.sep).join('/'));
})().catch(error=>{console.error('Offline package build failed: '+error.message);process.exitCode=1;});
