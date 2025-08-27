import * as cdk from "aws-cdk-lib";
import { Construct } from "constructs";
import { FrontendPipeline } from "./constructs/FrontendPipeline";

// import * as sqs from 'aws-cdk-lib/aws-sqs';

export class CdkPortfolioStack extends cdk.Stack {
  constructor(scope: Construct, id: string, props?: cdk.StackProps) {
    super(scope, id, props);
    new FrontendPipeline(this, "FrontendPipeline", {
      githubOwner: "AdamKuemmel",
      repoName: "PORTFOLIO_25_FE",
      branch: "main",
    });
  }
}
