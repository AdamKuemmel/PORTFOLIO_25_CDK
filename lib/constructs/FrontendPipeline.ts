import * as cdk from "aws-cdk-lib";
import * as codepipeline from "aws-cdk-lib/aws-codepipeline";
import * as codepipeline_actions from "aws-cdk-lib/aws-codepipeline-actions";
import * as codebuild from "aws-cdk-lib/aws-codebuild";
import * as s3 from "aws-cdk-lib/aws-s3";
import * as cloudfront from "aws-cdk-lib/aws-cloudfront";
import * as origins from "aws-cdk-lib/aws-cloudfront-origins";
import * as iam from "aws-cdk-lib/aws-iam";
import { Construct } from "constructs";

// Props for this pipeline construct
// this allows for flexible configuration of the pipeline and potential re-use of the construct, great for setting up dev - test -prod envs

export interface FrontendPipelineProps {
  githubOwner: string;
  repoName: string;
  branch?: string;
}

/**
 * A CDK construct that sets up a CI/CD pipeline for a frontend application.
 * It creates an S3 bucket for hosting, a CloudFront distribution for CDN,
 * a CodeBuild project for building the app, and a CodePipeline to orchestrate the process.
 */
export class FrontendPipeline extends Construct {
  constructor(scope: Construct, id: string, props: FrontendPipelineProps) {
    super(scope, id);

    const branch = props.branch || "main";

    // Create S3 bucket for hosting the static website
    const websiteBucket = new s3.Bucket(this, "WebsiteBucket", {
      publicReadAccess: false,
      blockPublicAccess: s3.BlockPublicAccess.BLOCK_ALL,
      objectOwnership: s3.ObjectOwnership.BUCKET_OWNER_ENFORCED,
      removalPolicy: cdk.RemovalPolicy.DESTROY,
      autoDeleteObjects: true,
    });

    // Create Origin Access Control for CloudFront to securely access S3
    const originAccessControl = new cloudfront.S3OriginAccessControl(
      this,
      "OAC",
      {
        description: "OAC for static website",
      }
    );

    // Set up CloudFront distribution with S3 as origin, configured for HTTPS and SPA routing
    const distribution = new cloudfront.Distribution(this, "Distribution", {
      defaultBehavior: {
        origin: origins.S3BucketOrigin.withOriginAccessControl(websiteBucket, {
          originAccessControl,
        }),
        viewerProtocolPolicy: cloudfront.ViewerProtocolPolicy.REDIRECT_TO_HTTPS,
        cachePolicy: cloudfront.CachePolicy.CACHING_OPTIMIZED,
      },
      defaultRootObject: "index.html",
      errorResponses: [
        {
          httpStatus: 404,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
        },
        {
          httpStatus: 403,
          responseHttpStatus: 200,
          responsePagePath: "/index.html",
        },
      ],
    });

    // Grant CloudFront permission to read objects from S3 bucket
    websiteBucket.addToResourcePolicy(
      new iam.PolicyStatement({
        sid: "AllowCloudFrontServicePrincipalReadOnly",
        effect: iam.Effect.ALLOW,
        principals: [new iam.ServicePrincipal("cloudfront.amazonaws.com")],
        actions: ["s3:GetObject"],
        resources: [websiteBucket.arnForObjects("*")],
        conditions: {
          StringEquals: {
            "AWS:SourceArn": `arn:aws:cloudfront::${
              cdk.Stack.of(this).account
            }:distribution/${distribution.distributionId}`,
          },
        },
      })
    );

    // Define CodeBuild project for building the frontend application
    const buildProject = new codebuild.PipelineProject(this, "BuildProject", {
      environment: {
        buildImage: codebuild.LinuxBuildImage.STANDARD_7_0,
      },
      buildSpec: codebuild.BuildSpec.fromObject({
        version: "0.2",
        phases: {
          install: {
            "runtime-versions": {
              nodejs: "20",
            },
            commands: ["npm ci"],
          },
          build: {
            commands: ["npm run build"],
          },
          post_build: {
            commands: [
              `aws s3 sync dist/ s3://${websiteBucket.bucketName} --delete`,
              // always invalidate for this
              `aws cloudfront create-invalidation --distribution-id ${distribution.distributionId} --paths "/*"`,
            ],
          },
        },
        artifacts: {
          files: ["**/*"],
          "base-directory": "dist",
        },
      }),
    });

    // Grant S3 read/write permissions to CodeBuild project
    websiteBucket.grantReadWrite(buildProject);
    // Grant CloudFront invalidation permissions to CodeBuild project
    buildProject.addToRolePolicy(
      new iam.PolicyStatement({
        actions: ["cloudfront:CreateInvalidation"],
        resources: [
          `arn:aws:cloudfront::${cdk.Stack.of(this).account}:distribution/${
            distribution.distributionId
          }`,
        ],
      })
    );

    // Define pipeline artifacts for source and build outputs
    const sourceOutput = new codepipeline.Artifact();
    const buildOutput = new codepipeline.Artifact();

    // Create the CodePipeline with Source and Build stages
    new codepipeline.Pipeline(this, "Pipeline", {
      stages: [
        {
          stageName: "Source",
          actions: [
            new codepipeline_actions.GitHubSourceAction({
              actionName: "GitHub_Source",
              owner: props.githubOwner,
              repo: props.repoName,
              branch: branch,
              //something new learned for this project, congifuring a new pipeline to an external github repo, previously i have only done this with azure repos
              oauthToken: cdk.SecretValue.secretsManager("github-token"),
              output: sourceOutput,
            }),
          ],
        },
        {
          stageName: "Build",
          actions: [
            new codepipeline_actions.CodeBuildAction({
              actionName: "Build",
              project: buildProject,
              input: sourceOutput,
              outputs: [buildOutput],
            }),
          ],
        },
      ],
    });

    // Output the website URL and bucket name for reference
    new cdk.CfnOutput(this, "WebsiteURL", {
      value: `https://${distribution.distributionDomainName}`,
    });

    new cdk.CfnOutput(this, "BucketName", {
      value: websiteBucket.bucketName,
    });
  }
}
