// State Box Contract — AVL Tree State Transitions
//
// Registers:
//   R4: SigmaProp  — owner public key
//   R5: AvlTree    — current AVL tree digest
//
// Context Extension:
//   var 0: Coll[Byte] — AVL proof
//   var 1: Int         — opType: 0=insert, 1=update
//   var 2: Coll[Byte] — key1 (32 bytes)
//   var 3: Coll[Byte] — value1 (37 bytes)
//   var 4: Coll[Byte] — key2 (optional, for batch)
//   var 5: Coll[Byte] — value2 (optional, for batch)
{
  val currentTree = SELF.R5[AvlTree].get
  val proof       = getVar[Coll[Byte]](0).get
  val opType      = getVar[Int](1).get

  val outputBox   = OUTPUTS(0)
  val newTree     = outputBox.R5[AvlTree].get

  val selfReplicating = outputBox.propositionBytes == SELF.propositionBytes
  val valuePreserved  = outputBox.value >= SELF.value

  // Build entries from context vars
  val key1   = getVar[Coll[Byte]](2).get
  val value1 = getVar[Coll[Byte]](3).get
  val entry1 = (key1, value1)

  // Check if second entry exists (batch operation)
  val hasEntry2 = getVar[Coll[Byte]](4).isDefined

  val treeValid = if (opType == 0) {
    // INSERT
    if (hasEntry2) {
      val key2   = getVar[Coll[Byte]](4).get
      val value2 = getVar[Coll[Byte]](5).get
      val entries = Coll(entry1, (key2, value2))
      currentTree.insert(entries, proof).get.digest == newTree.digest
    } else {
      val entries = Coll(entry1)
      currentTree.insert(entries, proof).get.digest == newTree.digest
    }
  } else {
    // UPDATE
    if (hasEntry2) {
      val key2   = getVar[Coll[Byte]](4).get
      val value2 = getVar[Coll[Byte]](5).get
      val entries = Coll(entry1, (key2, value2))
      currentTree.update(entries, proof).get.digest == newTree.digest
    } else {
      val entries = Coll(entry1)
      currentTree.update(entries, proof).get.digest == newTree.digest
    }
  }

  val ownerPk = SELF.R4[SigmaProp].get
  ownerPk && sigmaProp(selfReplicating && valuePreserved && treeValid)
}
