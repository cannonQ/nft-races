name := "phase-0.6-avl-roundtrip"
version := "0.1.0"
scalaVersion := "2.12.18"

// Plasma-Toolkit jar goes in /lib (unmanaged dependency)
// Source: https://github.com/K-Singh/Plasma-Toolkit
// Current release: v1.0.4 (appkit 5.x) — cheese is building a 6.0-compatible jar
// Place the jar file in this project's lib/ directory

libraryDependencies ++= Seq(
  "org.ergoplatform"    %% "ergo-appkit"      % "5.0.4",
  "org.scalatest"       %% "scalatest"        % "3.2.17" % Test,
  "com.google.guava"     % "guava"            % "31.1-jre",
  "org.slf4j"            % "slf4j-jdk14"      % "1.7.36",
  // LevelDB for LocalPlasmaMap persistent storage
  "org.ethereum"         % "leveldbjni-all"   % "1.18.3",
  "org.iq80.leveldb"     % "leveldb"          % "0.12",
  // JAXB for Java 11+
  "javax.xml.bind"       % "jaxb-api"         % "2.4.0-b180830.0359"
)

resolvers ++= Seq(
  "Sonatype Releases"   at "https://oss.sonatype.org/content/repositories/releases/",
  "Sonatype Snapshots"  at "https://oss.sonatype.org/content/repositories/snapshots/"
)

// Fork JVM for run to avoid SBT classloader issues with LevelDB native libs
fork := true
javaOptions ++= Seq("-Xmx2g")
