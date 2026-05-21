The Babel box token fee TXs are failing — the relay at ergopay.duckdns.org/api/v1/reducedTx returns 500 Internal Server Error. This was working on Feb 19. Can you check if the relay was restarted/redeployed since then?

We need two things from the relay:

The Java stack trace — check the Spring Boot logs when a Babel TX hits /api/v1/reducedTx. The full exception trace will tell us exactly what's failing.

Confirm these two relay features are still deployed:

Input context extensions: When an input has an "extension" field (e.g. { "0": "0402" }), the relay must attach it as a ContextExtension on the UnsignedInput
ErgoTree-based outputs: When an output has "ergoTree" instead of "address", the relay must use the ErgoTree bytes directly (don't try to derive from an address)
Example failing payload — this is what we POST to /api/v1/reducedTx:


{
  "unsignedTx": {
    "inputs": [
      { "boxId": "aabb..." },
      { "boxId": "ccdd...", "extension": { "0": "0402" } }
    ],
    "outputs": [
      {
        "value": "1000000",
        "address": "9treasury...",
        "assets": [{ "tokenId": "01dce8a5...", "amount": "370000" }],
        "additionalRegisters": { "R4": "0e05...", "R5": "0e20...", "R6": "0e08..." }
      },
      {
        "value": "234927040",
        "ergoTree": "18c1010604000e20...",
        "assets": [{ "tokenId": "01dce8a5...", "amount": "56" }],
        "additionalRegisters": { "R4": "08cd...", "R5": "05fcfe20", "R6": "0e20..." }
      }
    ]
  }
}
The second input has extension (Babel context extension) and the second output has ergoTree instead of address (Babel contract output). Simple ERG TXs (no extension, no ergoTree) work fine.